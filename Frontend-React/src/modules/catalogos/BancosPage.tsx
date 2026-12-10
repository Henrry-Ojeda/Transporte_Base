import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { catalogosApi } from '@/api/catalogos.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { confirmDeleteOrDeactivate } from '@/lib/sweetalert';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import type { BancoDto } from '@/types';

export const BancosPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { canCreate, canEdit, canDelete } = useModulePermissions('BANCOS');

  const [modalAbierto, setModalAbierto] = useState(false);
  const [modoEdicionId, setModoEdicionId] = useState<number | null>(null);

  const initialForm = { codigo: '', nombre: '' };
  const [form, setForm] = useState(initialForm);

  // Queries
  const { data: bancos = [], isLoading } = useQuery<BancoDto[]>({
    queryKey: ['bancos'],
    queryFn: () => catalogosApi.getBancos(),
  });

  // Mutaciones
  const guardarMutation = useMutation({
    mutationFn: (dto: typeof initialForm) =>
      modoEdicionId ? catalogosApi.actualizarBanco(modoEdicionId, dto) : catalogosApi.crearBanco(dto),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Banco guardado');
      queryClient.invalidateQueries({ queryKey: ['bancos'] });
      cerrarModal();
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al guardar banco');
    },
  });

  const eliminarMutation = useMutation({
    mutationFn: (id: number) => catalogosApi.eliminarBanco(id),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Banco eliminado');
      queryClient.invalidateQueries({ queryKey: ['bancos'] });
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

  const abrirModalEditar = (item: BancoDto) => {
    setModoEdicionId(item.id);
    setForm({
      codigo: item.codigo,
      nombre: item.nombre,
    });
    setModalAbierto(true);
  };

  const cerrarModal = () => {
    setModalAbierto(false);
    setModoEdicionId(null);
  };

  const columns: ColumnDef<BancoDto>[] = [
    {
      header: 'Código Bancario',
      accessorKey: 'codigo',
      sortable: true,
      cell: (row) => (
        <span
          style={{
            fontFamily: 'monospace',
            fontWeight: 800,
            fontSize: '13px',
            background: '#f1f5f9',
            padding: '3px 8px',
            borderRadius: '6px',
            color: '#0f172a',
          }}
        >
          {row.codigo}
        </span>
      ),
    },
    {
      header: 'Nombre de la Entidad Bancaria',
      accessorKey: 'nombre',
      sortable: true,
      cell: (row) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '8px',
              background: '#eff6ff',
              color: '#3b82f6',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '14px',
              flexShrink: 0,
            }}
          >
            <i className="fa-solid fa-building-columns"></i>
          </div>
          <span style={{ fontWeight: 700, color: '#0f172a' }}>{row.nombre}</span>
        </div>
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
              onClick={() => abrirModalEditar(row)}
              className="btn btn-sm btn-outline"
              style={{ height: '30px', padding: '0 8px', fontSize: '12px' }}
              title="Editar Banco"
            >
              <i className="fa-solid fa-pen-to-square"></i>
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={async () => {
                if (await confirmDeleteOrDeactivate('Eliminar la entidad bancaria', row.nombre)) {
                  eliminarMutation.mutate(row.id);
                }
              }}
              className="btn btn-sm btn-outline"
              style={{ height: '30px', padding: '0 8px', fontSize: '12px', color: '#dc2626', borderColor: '#fecaca' }}
              title="Eliminar"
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
            <i className="fa-solid fa-building-columns text-blue-600"></i>
            Bancos &amp; Entidades Receptoras
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 mb-0">
            Catálogo de bancos nacionales y códigos de 4 dígitos para cuentas y pagos a productores.
          </p>
        </div>

        <div>
          {canCreate && (
            <button
              type="button"
              onClick={abrirModalCrear}
              className="h-9 px-4 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-plus"></i> Nuevo Banco
            </button>
          )}
        </div>
      </div>

      {/* Tabla Principal */}
      <DataTable
        data={bancos}
        columns={columns}
        isLoading={isLoading}
        searchPlaceholder="Buscar por código (ej: 0102) o nombre de banco..."
        exportFileName="bancos_nacionales"
        searchFilter={(row, term) =>
          (row.nombre || '').toLowerCase().includes(term) || (row.codigo || '').toLowerCase().includes(term)
        }
      />

      {/* Modal Banco (Diseño Unificado Premium) */}
      {modalAbierto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-gradient-to-r from-slate-900 to-slate-800 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-sky-500/20 border border-sky-400/30 text-sky-300 flex items-center justify-center text-sm shrink-0">
                  <i className="fa-solid fa-building-columns"></i>
                </div>
                <div>
                  <h3 className="m-0 text-sm font-extrabold text-white leading-tight">
                    {modoEdicionId ? 'Editar Entidad Bancaria' : 'Registrar Nuevo Banco'}
                  </h3>
                  <p className="m-0 text-[11px] text-slate-300 mt-0.5">
                    Código SUDEBAN (4 dígitos) y nombre oficial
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
                if (!form.codigo.trim() || !form.nombre.trim()) {
                  toast.error('Código y nombre del banco son requeridos');
                  return;
                }
                if (!/^\d{4}$/.test(form.codigo.trim())) {
                  toast.error('El código bancario debe tener exactamente 4 dígitos numéricos');
                  return;
                }
                guardarMutation.mutate(form);
              }}
            >
              <div className="p-6 space-y-4 bg-white">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Código Bancario (4 Dígitos) <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={4}
                    value={form.codigo}
                    onChange={(e) => setForm({ ...form, codigo: e.target.value.replace(/\D/g, '') })}
                    placeholder="Ej: 0102"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white font-mono font-extrabold text-sm text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Nombre de la Entidad Bancaria <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    value={form.nombre}
                    onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                    placeholder="Ej: Banco de Venezuela"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white font-semibold text-sm text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                    required
                  />
                </div>
              </div>

              <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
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
                  {guardarMutation.isPending ? 'Guardando...' : (modoEdicionId ? 'Guardar Cambios' : 'Registrar Banco')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default BancosPage;
