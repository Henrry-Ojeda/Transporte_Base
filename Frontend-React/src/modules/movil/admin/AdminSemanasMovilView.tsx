import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { finanzasApi } from '@/api/finanzas.api';
import { getHoyLocalYMD } from '@/utils/fechaLocal';
import type { CicloSemanalDto } from '@/types';

interface Props {
  onBack: () => void;
  puedeCrear: boolean;
  puedeEditar: boolean;
  puedeEliminar: boolean;
  tasaBcvHoy: number;
  onSemanaActualizada?: () => void;
}

export const AdminSemanasMovilView: React.FC<Props> = ({
  onBack,
  puedeCrear,
  puedeEditar,
  puedeEliminar,
  tasaBcvHoy,
  onSemanaActualizada,
}) => {
  const [semanas, setSemanas] = useState<CicloSemanalDto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [filtroEstado, setFiltroEstado] = useState<'TODAS' | 'ABIERTO' | 'CERRADO' | 'PENDIENTE'>('TODAS');
  const [busqueda, setBusqueda] = useState('');
  const [procesandoId, setProcesandoId] = useState<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [codigo, setCodigo] = useState('');
  const [fechaInicio, setFechaInicio] = useState(getHoyLocalYMD());
  const [fechaFin, setFechaFin] = useState(getHoyLocalYMD());
  const [obs, setObs] = useState('');
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const data = await finanzasApi.getCiclos();
      const sorted = [...data].sort((a, b) =>
        String(b.fechaInicio || '').localeCompare(String(a.fechaInicio || ''))
      );
      setSemanas(sorted);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al cargar semanas operativas');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const abiertasCount = useMemo(
    () => semanas.filter((s) => String(s.estado || '').toUpperCase() === 'ABIERTO').length,
    [semanas]
  );

  const filtradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return semanas.filter((s) => {
      const est = String(s.estado || '').toUpperCase();
      if (filtroEstado === 'PENDIENTE') {
        if (est === 'ABIERTO' || est === 'CERRADO') return false;
      } else if (filtroEstado !== 'TODAS' && est !== filtroEstado) {
        return false;
      }
      if (!q) return true;
      return (
        String(s.codigo || '').toLowerCase().includes(q) ||
        String(s.fechaInicio || '').includes(q) ||
        String(s.fechaFin || '').includes(q)
      );
    });
  }, [semanas, filtroEstado, busqueda]);

  const abrirCrear = () => {
    setEditId(null);
    const hoy = getHoyLocalYMD();
    const dFin = new Date(`${hoy}T12:00:00`);
    dFin.setDate(dFin.getDate() + 6);
    const finYmd = `${dFin.getFullYear()}-${String(dFin.getMonth() + 1).padStart(2, '0')}-${String(dFin.getDate()).padStart(2, '0')}`;
    setCodigo(`Semana ${semanas.length + 1}`);
    setFechaInicio(hoy);
    setFechaFin(finYmd);
    setObs('');
    setModalOpen(true);
  };

  const abrirEditar = (s: CicloSemanalDto) => {
    setEditId(s.id);
    setCodigo(s.codigo || '');
    setFechaInicio(String(s.fechaInicio || '').split('T')[0]);
    setFechaFin(String(s.fechaFin || '').split('T')[0]);
    setObs((s as any).observaciones || '');
    setModalOpen(true);
  };

  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codigo.trim() || !fechaInicio || !fechaFin) {
      toast.error('Completa código, fecha de inicio y fecha fin');
      return;
    }
    setGuardando(true);
    try {
      if (editId) {
        await finanzasApi.editarCiclo(editId, { codigo: codigo.trim(), fechaInicio, fechaFin, observaciones: obs });
        toast.success('Semana actualizada');
      } else {
        await finanzasApi.crearCiclo({ codigo: codigo.trim(), fechaInicio, fechaFin, observaciones: obs });
        toast.success('Semana operativa creada');
      }
      setModalOpen(false);
      await cargar();
      onSemanaActualizada?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al guardar semana');
    } finally {
      setGuardando(false);
    }
  };

  const handleActivar = async (s: CicloSemanalDto) => {
    if (!window.confirm(`¿Activar la semana "${s.codigo}"?`)) return;
    setProcesandoId(s.id);
    try {
      const res = await finanzasApi.activarCiclo(s.id);
      toast.success(res?.message || `Semana "${s.codigo}" activada`);
      await cargar();
      onSemanaActualizada?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudo activar la semana');
    } finally {
      setProcesandoId(null);
    }
  };

  const handleCerrar = async (s: CicloSemanalDto) => {
    const stockStr = window.prompt(`Cerrar "${s.codigo}". Stock final en tanques (Litros):`, '0');
    if (stockStr === null) return;
    const stock = Number(stockStr.replace(',', '.')) || 0;
    setProcesandoId(s.id);
    try {
      const res = await finanzasApi.cerrarCiclo(s.id, stock, tasaBcvHoy > 0 ? tasaBcvHoy : undefined);
      toast.success(res?.message || `Semana "${s.codigo}" cerrada`);
      await cargar();
      onSemanaActualizada?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudo cerrar la semana');
    } finally {
      setProcesandoId(null);
    }
  };

  const handleReabrir = async (s: CicloSemanalDto) => {
    const motivo = window.prompt(`Motivo para reabrir "${s.codigo}":`, 'Ajuste operativo');
    if (!motivo || !motivo.trim()) return;
    setProcesandoId(s.id);
    try {
      const res = await finanzasApi.reabrirCiclo(s.id, motivo.trim());
      toast.success(res?.message || `Semana "${s.codigo}" reabierta`);
      await cargar();
      onSemanaActualizada?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudo reabrir la semana');
    } finally {
      setProcesandoId(null);
    }
  };

  const handleEliminar = async (s: CicloSemanalDto) => {
    if (!window.confirm(`¿Eliminar "${s.codigo}"? (Solo permitido si no tiene movimientos registrados)`)) return;
    setProcesandoId(s.id);
    try {
      const res = await finanzasApi.eliminarCiclo(s.id);
      toast.success(res?.message || 'Semana eliminada');
      await cargar();
      onSemanaActualizada?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudo eliminar la semana');
    } finally {
      setProcesandoId(null);
    }
  };

  const badgeEstado = (estado: string) => {
    const up = (estado || '').toUpperCase();
    if (up === 'ABIERTO') return { bg: '#dcfce7', color: '#166534', label: '🟢 ABIERTO' };
    if (up === 'CERRADO') return { bg: '#e2e8f0', color: '#334155', label: '🔒 CERRADO' };
    return { bg: '#fef3c7', color: '#92400e', label: `🟡 ${up || 'PENDIENTE'}` };
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <button
          type="button"
          onClick={onBack}
          style={{
            background: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: '10px',
            padding: '7px 12px',
            fontSize: '12.5px',
            fontWeight: 800,
            color: '#0f172a',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <i className="fa-solid fa-arrow-left"></i> Gestión
        </button>
        <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a' }}>Semanas Operativas</div>
        {puedeCrear ? (
          <button
            type="button"
            onClick={abrirCrear}
            style={{
              background: '#2563eb',
              color: '#fff',
              border: 'none',
              borderRadius: '10px',
              padding: '7px 11px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            + Semana
          </button>
        ) : (
          <div style={{ width: '64px' }} />
        )}
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
        <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '13px', padding: '10px 12px' }}>
          <div style={{ fontSize: '10px', fontWeight: 800, color: '#047857' }}>ABIERTAS AHORA</div>
          <div style={{ fontSize: '20px', fontWeight: 900, color: '#065f46' }}>{abiertasCount}</div>
        </div>
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '13px', padding: '10px 12px' }}>
          <div style={{ fontSize: '10px', fontWeight: 800, color: '#64748b' }}>TOTAL SEMANAS</div>
          <div style={{ fontSize: '20px', fontWeight: 900, color: '#0f172a' }}>{semanas.length}</div>
        </div>
      </div>

      {/* Filtros */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {(['TODAS', 'ABIERTO', 'PENDIENTE', 'CERRADO'] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFiltroEstado(f)}
            style={{
              flex: 1,
              minWidth: '72px',
              padding: '7px 8px',
              borderRadius: '10px',
              border: filtroEstado === f ? 'none' : '1px solid #cbd5e1',
              background: filtroEstado === f ? '#0f172a' : '#ffffff',
              color: filtroEstado === f ? '#ffffff' : '#475569',
              fontSize: '11px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            {f}
          </button>
        ))}
      </div>

      <input
        type="text"
        placeholder="🔍 Buscar semana o fecha..."
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        style={{
          width: '100%',
          padding: '10px 12px',
          borderRadius: '12px',
          border: '1.5px solid #cbd5e1',
          background: '#ffffff',
          fontSize: '13px',
        }}
      />

      {cargando ? (
        <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', fontWeight: 700 }}>
          Cargando semanas...
        </div>
      ) : filtradas.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', fontWeight: 700 }}>
          Sin semanas para el filtro seleccionado.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
          {filtradas.slice(0, 60).map((s) => {
            const est = String(s.estado || '').toUpperCase();
            const b = badgeEstado(est);
            const busy = procesandoId === s.id;
            return (
              <div
                key={s.id}
                style={{
                  background: '#ffffff',
                  borderRadius: '14px',
                  padding: '12px 14px',
                  border: est === 'ABIERTO' ? '1.5px solid #10b981' : '1px solid #e2e8f0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 900, color: '#0f172a' }}>{s.codigo}</div>
                    <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>
                      📅 {String(s.fechaInicio || '').split('T')[0]} ➔ {String(s.fechaFin || '').split('T')[0]}
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: '10.5px',
                      fontWeight: 900,
                      padding: '4px 9px',
                      borderRadius: '999px',
                      background: b.bg,
                      color: b.color,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {b.label}
                  </span>
                </div>

                {puedeEditar && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {est !== 'ABIERTO' && est !== 'CERRADO' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleActivar(s)}
                        style={{ background: '#059669', color: '#fff', border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                      >
                        ▶️ Activar
                      </button>
                    )}
                    {est === 'ABIERTO' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCerrar(s)}
                        style={{ background: '#f59e0b', color: '#fff', border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                      >
                        🔒 Cerrar
                      </button>
                    )}
                    {est === 'CERRADO' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReabrir(s)}
                        style={{ background: '#0284c7', color: '#fff', border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                      >
                        🔓 Reabrir
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => abrirEditar(s)}
                      style={{ background: '#eff6ff', color: '#2563eb', border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                    >
                      ✏️ Editar
                    </button>
                    {puedeEliminar && est !== 'ABIERTO' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleEliminar(s)}
                        style={{ background: '#fef2f2', color: '#dc2626', border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                      >
                        🗑️ Eliminar
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.65)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <form
            onSubmit={handleGuardar}
            style={{
              width: '100%',
              maxWidth: '420px',
              background: '#ffffff',
              borderRadius: '18px',
              padding: '18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a' }}>
              {editId ? 'Editar Semana Operativa' : 'Nueva Semana Operativa'}
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Nombre / Código</label>
              <input
                type="text"
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                required
                style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 700 }}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Inicio</label>
                <input
                  type="date"
                  value={fechaInicio}
                  onChange={(e) => setFechaInicio(e.target.value)}
                  required
                  style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
                />
              </div>
              <div>
                <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Fin</label>
                <input
                  type="date"
                  value={fechaFin}
                  onChange={(e) => setFechaFin(e.target.value)}
                  required
                  style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
                />
              </div>
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Observaciones</label>
              <input
                type="text"
                value={obs}
                onChange={(e) => setObs(e.target.value)}
                placeholder="Opcional..."
                style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
              />
            </div>
            <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                style={{ flex: 1, padding: '10px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 800, cursor: 'pointer' }}
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardando}
                style={{ flex: 1, padding: '10px', borderRadius: '10px', border: 'none', background: '#2563eb', color: '#fff', fontWeight: 800, cursor: 'pointer' }}
              >
                {guardando ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
