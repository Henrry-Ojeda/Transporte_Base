import { getHoyLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { confirmDeleteOrDeactivate } from '@/lib/sweetalert';
import { bcvApi, type BcvHistoricoDto } from '@/api/bcv.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { useModulePermissions } from '@/hooks/useModulePermissions';

const parseFechaLocal = (iso?: string | null): Date | null => {
  if (!iso) return null;
  const clean = String(iso).split('T')[0];
  const p = clean.split('-').map(Number);
  if (p.length === 3 && !p.some(isNaN)) return new Date(p[0], p[1] - 1, p[2]);
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
};

const fmtFechaLarga = (iso?: string | null) => {
  const d = parseFechaLocal(iso);
  return d ? d.toLocaleDateString('es-VE', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' }) : '-';
};

const fmtFechaCorta = (iso?: string | null) => {
  const d = parseFechaLocal(iso);
  return d ? d.toLocaleDateString('es-VE') : '-';
};

export const HistorialBcvPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { canCreate, canEdit, canDelete } = useModulePermissions('HISTORIAL_BCV');

  const [modalNuevo, setModalNuevo] = useState(false);
  const [modalEditar, setModalEditar] = useState(false);
  const [itemEditar, setItemEditar] = useState<BcvHistoricoDto | null>(null);

  const [form, setForm] = useState({
    fecha: getHoyLocalYMD(),
    tasa: 0,
    fuente: 'BANCO CENTRAL DE VENEZUELA (BCV)',
    observacion: 'Registro oficial',
  });

  const [formEditar, setFormEditar] = useState({
    fecha: '',
    tasa: 0,
    fuente: '',
    observacion: '',
  });

  const { data: historial = [], isLoading } = useQuery<BcvHistoricoDto[]>({
    queryKey: ['bcv-historial'],
    queryFn: () => bcvApi.getHistorial(1000),
  });

  const { data: tasaHoy, refetch: refetchTasa } = useQuery({
    queryKey: ['bcv-rate'],
    queryFn: () => bcvApi.getTasaHoy(),
  });

  const registrarMutation = useMutation({
    mutationFn: (payload: { fecha: string; tasa: number; tasaDolarBs: number; fuente?: string; observacion?: string }) =>
      bcvApi.registrarTasa(payload),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Tasa oficial registrada exitosamente');
      queryClient.invalidateQueries({ queryKey: ['bcv-historial'] });
      queryClient.invalidateQueries({ queryKey: ['bcv-rate'] });
      queryClient.invalidateQueries({ queryKey: ['bcv-hoy'] });
      setModalNuevo(false);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al registrar tasa');
    },
  });

  const editarMutation = useMutation({
    mutationFn: (payload: { id: number; data: { fecha: string; tasaDolarBs: number; fuente?: string; observacion?: string } }) =>
      bcvApi.editarTasa(payload.id, payload.data),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Tasa oficial actualizada exitosamente');
      queryClient.invalidateQueries({ queryKey: ['bcv-historial'] });
      queryClient.invalidateQueries({ queryKey: ['bcv-rate'] });
      queryClient.invalidateQueries({ queryKey: ['bcv-hoy'] });
      setModalEditar(false);
      setItemEditar(null);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al actualizar tasa');
    },
  });

  const eliminarMutation = useMutation({
    mutationFn: (id: number) => bcvApi.eliminarTasa(id),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Tasa oficial eliminada');
      queryClient.invalidateQueries({ queryKey: ['bcv-historial'] });
      queryClient.invalidateQueries({ queryKey: ['bcv-rate'] });
      queryClient.invalidateQueries({ queryKey: ['bcv-hoy'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al eliminar tasa');
    },
  });

  const sincronizarMutation = useMutation({
    mutationFn: () => bcvApi.sincronizarFaltantes(30),
    onSuccess: (res) => {
      if (res.insertados > 0) {
        toast.success(res.message || `Se agregaron ${res.insertados} tasas BCV faltantes.`);
      } else {
        toast.info(res.message || 'Tu historial BCV ya está al día.');
      }
      queryClient.invalidateQueries({ queryKey: ['bcv-historial'] });
      queryClient.invalidateQueries({ queryKey: ['bcv-rate'] });
      queryClient.invalidateQueries({ queryKey: ['bcv-hoy'] });
    },
    onError: (err: any) => {
      let msg = err.response?.data?.message || err.message || '';
      if (typeof err.response?.data === 'string' && err.response.data.includes('<html')) {
        msg = 'Servicio temporalmente no disponible (502). Intente nuevamente.';
      }
      toast.error(msg || 'Error al sincronizar el histórico BCV.');
    },
  });

  const columns: ColumnDef<BcvHistoricoDto>[] = [
    {
      header: 'Fecha Oficial',
      accessorKey: 'fecha',
      sortable: true,
      cell: (row) => (
        <span style={{ fontWeight: 700, color: '#0f172a' }}>
          {fmtFechaLarga(row.fecha)}
        </span>
      ),
    },
    {
      header: 'Tasa de Cambio Oficial (Bs. / USD)',
      accessorKey: 'tasaDolarBs',
      sortable: true,
      cell: (row) => {
        const val = Number(row.tasaDolarBs ?? row.tasa ?? (row as any).TasaDolarBs ?? 0);
        return (
          <span style={{ fontWeight: 900, color: '#059669', fontSize: '15px', fontFamily: 'monospace' }}>
            Bs. {!isNaN(val) && val > 0 ? val.toLocaleString('es-VE', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) : '---'}
          </span>
        );
      },
    },
    {
      header: 'Fuente & Observación',
      cell: (row) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '12px', color: '#475569' }}>
          <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <i className="fa-solid fa-building-columns" style={{ color: '#0284c7' }}></i>
            {row.fuente || 'Banco Central de Venezuela (BCV)'}
          </span>
          {row.observacion && (
            <span style={{ fontSize: '11px', color: '#94a3b8' }}>{row.observacion}</span>
          )}
        </div>
      ),
    },
    {
      header: 'Acciones',
      className: 'text-right',
      cell: (row) => {
        const id = row.id ?? (row as any).Id;
        const val = Number(row.tasaDolarBs ?? row.tasa ?? (row as any).TasaDolarBs ?? 0);
        const fechaStr = row.fecha ? String(row.fecha).split('T')[0] : '';
        return (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '6px' }}>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setItemEditar(row);
                  setFormEditar({
                    fecha: fechaStr,
                    tasa: val,
                    fuente: row.fuente || 'BANCO CENTRAL DE VENEZUELA (BCV)',
                    observacion: row.observacion || '',
                  });
                  setModalEditar(true);
                }}
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                  color: '#2563eb',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
                title="Editar Tasa BCV"
              >
                <i className="fa-solid fa-pen-to-square" style={{ fontSize: '13px' }}></i>
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={async () => {
                  if (!id) return;
                  const confirmacion = await confirmDeleteOrDeactivate(
                    'Eliminar Tasa BCV',
                    `¿Está seguro de eliminar el registro de tasa del ${fmtFechaCorta(row.fecha)} (${val.toFixed(4)} Bs.)?`
                  );
                  if (confirmacion) {
                    eliminarMutation.mutate(id);
                  }
                }}
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  border: '1px solid #fecaca',
                  background: '#fef2f2',
                  color: '#ef4444',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
                title="Eliminar Tasa BCV"
              >
                <i className="fa-solid fa-trash-can" style={{ fontSize: '13px' }}></i>
              </button>
            )}
          </div>
        );
      },
    },
  ];

  const tasaActual = Number(
    tasaHoy?.tasaDolarBs ?? 
    (tasaHoy as any)?.data?.tasaDolarBs ?? 
    (tasaHoy as any)?.tasa ?? 
    (historial[0]?.tasaDolarBs) ?? 
    (historial[0]?.tasa) ?? 
    0
  );

  const variacionDiaria = useMemo(() => {
    if (historial.length < 2) return null;
    const t0 = Number(historial[0]?.tasaDolarBs ?? historial[0]?.tasa ?? (historial[0] as any)?.TasaDolarBs ?? 0);
    const t1 = Number(historial[1]?.tasaDolarBs ?? historial[1]?.tasa ?? (historial[1] as any)?.TasaDolarBs ?? 0);
    if (t0 <= 0 || t1 <= 0) return null;
    const diff = t0 - t1;
    const pct = (diff / t1) * 100;
    return { diff, pct, fechaAnterior: fmtFechaCorta(historial[1]?.fecha) };
  }, [historial]);

  return (
    <div>
      {/* VISTA HEADER */}
      <div className="view-header">
        <div>
          <h1 className="view-title">
            <i className="fa-solid fa-chart-line" style={{ color: '#2563eb', marginRight: '8px' }}></i>
            Historial de Tasas Oficiales BCV
          </h1>
          <p className="view-subtitle">
            Registro, sincronización histórica automática y control de tasas USD/VES del BCV.
          </p>
        </div>

        <div className="view-actions" style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          {canCreate && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => sincronizarMutation.mutate()}
              disabled={sincronizarMutation.isPending}
              title="Consulta el histórico oficial del BCV y agrega automáticamente todos los días faltantes hasta hoy"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                fontWeight: 700,
                padding: '9px 16px',
                background: '#ffffff',
                borderColor: '#0284c7',
                color: '#0369a1',
              }}
            >
              <i className={`fa-solid fa-arrows-rotate ${sincronizarMutation.isPending ? 'fa-spin' : ''}`}></i>
              {sincronizarMutation.isPending ? 'Sincronizando...' : 'Sincronizar Faltantes BCV'}
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setModalNuevo(true)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                fontWeight: 700,
                padding: '9px 18px',
                background: '#2563eb',
                border: 'none',
              }}
            >
              <i className="fa-solid fa-plus"></i> Registrar Nueva Tasa
            </button>
          )}
        </div>
      </div>

      {/* MINI RESUMEN / KPIS BCV */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', marginBottom: '22px' }}>
        <div
          className="kpi-card"
          style={{
            borderRadius: '12px',
            padding: '16px 20px',
            border: '1px solid var(--t-border)',
          }}
        >
          <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--t-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>
            <i className="fa-solid fa-sack-dollar" style={{ color: 'var(--t-accent)', marginRight: '6px' }}></i> Tasa Oficial Actual
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
            <span style={{ fontSize: '26px', fontWeight: 800, color: '#059669', letterSpacing: '-0.5px' }}>
              Bs. {!isNaN(tasaActual) && tasaActual > 0 ? tasaActual.toLocaleString('es-VE', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) : '---'}
            </span>
            <span style={{ fontSize: '12px', color: 'var(--t-muted)', fontWeight: 700 }}>VES/USD</span>
          </div>
          <div style={{ fontSize: '12px', color: 'var(--t-muted)', marginTop: '4px', fontWeight: 600 }}>
            <i className="fa-regular fa-clock" style={{ marginRight: '4px' }}></i> Vigencia: {tasaHoy?.fecha ? fmtFechaCorta(tasaHoy.fecha) : 'Actual'}
          </div>
        </div>

        <div
          className="kpi-card"
          style={{
            borderRadius: '12px',
            padding: '16px 20px',
            border: '1px solid var(--t-border)',
          }}
        >
          <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--t-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>
            <i className="fa-solid fa-arrow-trend-up" style={{ color: '#d97706', marginRight: '6px' }}></i> Variación vs. Tasa Anterior
          </div>
          {variacionDiaria ? (
            <>
              <div
                style={{
                  fontSize: '22px',
                  fontWeight: 800,
                  fontFamily: 'monospace',
                  color: variacionDiaria.diff >= 0 ? '#b45309' : '#059669',
                }}
              >
                {variacionDiaria.diff >= 0 ? '+' : ''}Bs. {variacionDiaria.diff.toLocaleString('es-VE', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}
                <span style={{ fontSize: '13px', marginLeft: '6px', fontWeight: 700 }}>
                  ({variacionDiaria.pct >= 0 ? '+' : ''}{variacionDiaria.pct.toFixed(2)}%)
                </span>
              </div>
              <div style={{ fontSize: '12px', color: 'var(--t-muted)', marginTop: '4px', fontWeight: 500 }}>
                Respecto al registro del {variacionDiaria.fechaAnterior}
              </div>
            </>
          ) : (
            <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--t-muted)', marginTop: '6px' }}>
              Sin registro previo para comparar
            </div>
          )}
        </div>

        <div
          className="kpi-card"
          style={{
            borderRadius: '12px',
            padding: '16px 20px',
            border: '1px solid var(--t-border)',
          }}
        >
          <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--t-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>
            <i className="fa-solid fa-database" style={{ color: '#7c3aed', marginRight: '6px' }}></i> Registros en Historial
          </div>
          <div style={{ fontSize: '26px', fontWeight: 800, color: 'var(--t-accent)' }}>
            {historial.length}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--t-muted)', marginTop: '4px', fontWeight: 500 }}>
            Tasas registradas en la base de datos
          </div>
        </div>
      </div>

      {/* Tabla Principal */}
      <DataTable
        data={historial}
        columns={columns}
        isLoading={isLoading}
        searchPlaceholder="Buscar por fecha, tasa..."
        exportFileName="historial_bcv"
        searchFilter={(row, term) => {
          const val = (row.tasaDolarBs ?? row.tasa ?? '').toString();
          const fechaStr = row.fecha ? new Date(row.fecha).toLocaleDateString('es-VE') : '';
          return val.toLowerCase().includes(term.toLowerCase()) || fechaStr.toLowerCase().includes(term.toLowerCase());
        }}
      />

      {/* Modal Nueva Tasa */}
      {modalNuevo &&
        createPortal(
          <div
            onClick={() => setModalNuevo(false)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              backgroundColor: 'rgba(15, 23, 42, 0.72)',
              backdropFilter: 'blur(3px)',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ width: '100%', maxWidth: '420px', background: '#ffffff', borderRadius: '16px', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.28)' }}
            >
              <div style={{ padding: '16px 20px', background: '#0f172a', borderRadius: '16px 16px 0 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: '#ffffff' }}>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#ffffff' }}>
                  <i className="fa-solid fa-sack-dollar" style={{ color: '#38bdf8', marginRight: '8px' }}></i>
                  Registrar Tasa Oficial BCV
                </h3>
                <button
                  type="button"
                  onClick={() => setModalNuevo(false)}
                  style={{ background: 'rgba(255,255,255,0.16)', border: 'none', color: '#ffffff', width: '30px', height: '30px', borderRadius: '8px', cursor: 'pointer', fontSize: '18px' }}
                >
                  &times;
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (form.tasa <= 0) {
                    toast.error('La tasa debe ser mayor a 0');
                    return;
                  }
                  registrarMutation.mutate({
                    fecha: form.fecha,
                    tasa: form.tasa,
                    tasaDolarBs: form.tasa,
                  });
                }}
              >
                <div style={{ padding: '20px' }}>
                  <div style={{ marginBottom: '14px' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                      Fecha Oficial *
                    </label>
                    <input
                      type="date"
                      value={form.fecha}
                      onChange={(e) => setForm({ ...form, fecha: e.target.value })}
                      className="form-input"
                      style={{ width: '100%', height: '38px', borderRadius: '8px' }}
                      required
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                      Tasa de Cambio Oficial (Bs. / USD) *
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      value={form.tasa || ''}
                      onChange={(e) => setForm({ ...form, tasa: Number(e.target.value) })}
                      placeholder={tasaActual > 0 ? tasaActual.toFixed(4) : '0.0000'}
                      className="form-input"
                      style={{ width: '100%', height: '42px', fontSize: '16px', fontWeight: 800, color: '#059669', borderRadius: '8px' }}
                      required
                    />
                  </div>
                </div>

                <div style={{ padding: '12px 20px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', borderRadius: '0 0 16px 16px', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button type="button" onClick={() => setModalNuevo(false)} className="btn btn-outline" style={{ height: '36px', padding: '0 14px', borderRadius: '8px' }}>
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={registrarMutation.isPending}
                    className="btn btn-primary"
                    style={{ height: '36px', padding: '0 18px', borderRadius: '8px', background: '#2563eb', border: 'none', fontWeight: 700 }}
                  >
                    {registrarMutation.isPending ? 'Guardando...' : 'Guardar Tasa'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Modal Editar Tasa */}
      {modalEditar && itemEditar &&
        createPortal(
          <div
            onClick={() => setModalEditar(false)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              backgroundColor: 'rgba(15, 23, 42, 0.72)',
              backdropFilter: 'blur(3px)',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ width: '100%', maxWidth: '440px', background: '#ffffff', borderRadius: '16px', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.28)' }}
            >
              <div style={{ padding: '16px 20px', background: '#0f172a', borderRadius: '16px 16px 0 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: '#ffffff' }}>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#ffffff' }}>
                  <i className="fa-solid fa-pen-to-square" style={{ color: '#38bdf8', marginRight: '8px' }}></i>
                  Editar Tasa Oficial BCV
                </h3>
                <button
                  type="button"
                  onClick={() => setModalEditar(false)}
                  style={{ background: 'rgba(255,255,255,0.16)', border: 'none', color: '#ffffff', width: '30px', height: '30px', borderRadius: '8px', cursor: 'pointer', fontSize: '18px' }}
                >
                  &times;
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const id = itemEditar.id ?? (itemEditar as any).Id;
                  if (!id) return;
                  if (formEditar.tasa <= 0) {
                    toast.error('La tasa debe ser mayor a 0');
                    return;
                  }
                  editarMutation.mutate({
                    id,
                    data: {
                      fecha: formEditar.fecha,
                      tasaDolarBs: formEditar.tasa,
                      fuente: formEditar.fuente,
                      observacion: formEditar.observacion,
                    },
                  });
                }}
              >
                <div style={{ padding: '20px' }}>
                  <div style={{ marginBottom: '14px' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                      Fecha Oficial *
                    </label>
                    <input
                      type="date"
                      value={formEditar.fecha}
                      onChange={(e) => setFormEditar({ ...formEditar, fecha: e.target.value })}
                      className="form-input"
                      style={{ width: '100%', height: '38px', borderRadius: '8px' }}
                      required
                    />
                  </div>

                  <div style={{ marginBottom: '14px' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                      Tasa de Cambio Oficial (Bs. / USD) *
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      value={formEditar.tasa || ''}
                      onChange={(e) => setFormEditar({ ...formEditar, tasa: Number(e.target.value) })}
                      placeholder={tasaActual > 0 ? tasaActual.toFixed(4) : '0.0000'}
                      className="form-input"
                      style={{ width: '100%', height: '42px', fontSize: '16px', fontWeight: 800, color: '#059669', borderRadius: '8px' }}
                      required
                    />
                  </div>

                  <div style={{ marginBottom: '14px' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                      Fuente &amp; Certificación
                    </label>
                    <input
                      type="text"
                      value={formEditar.fuente}
                      onChange={(e) => setFormEditar({ ...formEditar, fuente: e.target.value })}
                      placeholder="BANCO CENTRAL DE VENEZUELA (BCV)"
                      className="form-input"
                      style={{ width: '100%', height: '38px', borderRadius: '8px' }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                      Observación
                    </label>
                    <input
                      type="text"
                      value={formEditar.observacion}
                      onChange={(e) => setFormEditar({ ...formEditar, observacion: e.target.value })}
                      placeholder="Ej: Corrección manual de tasa oficial"
                      className="form-input"
                      style={{ width: '100%', height: '38px', borderRadius: '8px' }}
                    />
                  </div>
                </div>

                <div style={{ padding: '12px 20px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', borderRadius: '0 0 16px 16px', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <button type="button" onClick={() => setModalEditar(false)} className="btn btn-outline" style={{ height: '36px', padding: '0 14px', borderRadius: '8px' }}>
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={editarMutation.isPending}
                    className="btn btn-primary"
                    style={{ height: '36px', padding: '0 18px', borderRadius: '8px', background: '#2563eb', border: 'none', fontWeight: 700 }}
                  >
                    {editarMutation.isPending ? 'Guardando...' : 'Actualizar Tasa'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default HistorialBcvPage;
