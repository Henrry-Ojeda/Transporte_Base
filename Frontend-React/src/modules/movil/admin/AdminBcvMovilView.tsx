import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { bcvApi, type BcvHistoricoDto } from '@/api/bcv.api';
import { getHoyLocalYMD } from '@/utils/fechaLocal';

interface Props {
  onBack: () => void;
  puedeCrear: boolean;
  puedeEditar: boolean;
  puedeEliminar: boolean;
  onTasaActualizada?: (nuevaTasa: number) => void;
}

const fmtBs = (n: number) =>
  Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const fmtMoneda = (n: number) =>
  Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const AdminBcvMovilView: React.FC<Props> = ({
  onBack,
  puedeCrear,
  puedeEditar,
  puedeEliminar,
  onTasaActualizada,
}) => {
  const [historial, setHistorial] = useState<BcvHistoricoDto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [sincronizando, setSincronizando] = useState(false);
  const [busqueda, setBusqueda] = useState('');

  // Calculadora rápida USD <-> Bs
  const [calcUsd, setCalcUsd] = useState('100');
  const [calcBs, setCalcBs] = useState('');
  const [tasaCalc, setTasaCalc] = useState<number>(0);

  // Modal Crear / Editar
  const [modalOpen, setModalOpen] = useState(false);
  const [editandoId, setEditandoId] = useState<number | null>(null);
  const [formFecha, setFormFecha] = useState(getHoyLocalYMD());
  const [formTasa, setFormTasa] = useState('');
  const [formFuente, setFormFuente] = useState('BANCO CENTRAL DE VENEZUELA (BCV)');
  const [formObs, setFormObs] = useState('');
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const data = await bcvApi.getHistorial(365);
      const ordenado = [...data].sort((a, b) =>
        String(b.fecha || '').localeCompare(String(a.fecha || ''))
      );
      setHistorial(ordenado);
      const primera = Number(ordenado[0]?.tasaDolarBs ?? ordenado[0]?.tasa ?? 0);
      if (primera > 0) {
        setTasaCalc((prev) => (prev > 0 ? prev : primera));
        setCalcBs(fmtMoneda(100 * primera));
        onTasaActualizada?.(primera);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudo cargar el historial BCV');
    } finally {
      setCargando(false);
    }
  }, [onTasaActualizada]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const tasaHoy = Number(historial[0]?.tasaDolarBs ?? historial[0]?.tasa ?? 0);
  const tasaAyer = Number(historial[1]?.tasaDolarBs ?? historial[1]?.tasa ?? 0);
  const deltaPct = tasaAyer > 0 ? ((tasaHoy - tasaAyer) / tasaAyer) * 100 : 0;

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return historial.slice(0, 90);
    return historial
      .filter((h) => {
        const f = String(h.fecha || '').split('T')[0];
        const t = String(h.tasaDolarBs ?? h.tasa ?? '');
        const fuente = String(h.fuente || '').toLowerCase();
        return f.includes(q) || t.includes(q) || fuente.includes(q);
      })
      .slice(0, 120);
  }, [historial, busqueda]);

  const handleSincronizar = async () => {
    if (sincronizando) return;
    setSincronizando(true);
    try {
      const res = await bcvApi.sincronizarFaltantes(30);
      toast.success(res?.message || `Sincronización completada (${res?.insertados ?? 0} tasa(s) nuevas)`);
      await cargar();
    } catch {
      try {
        const live = await bcvApi.sincronizarTasaBcvLive();
        toast.success(`Tasa oficial sincronizada: Bs. ${fmtBs(live.tasa)}`);
        await cargar();
      } catch (err2: any) {
        toast.error(err2?.response?.data?.message || err2?.message || 'No se pudo sincronizar la tasa BCV');
      }
    } finally {
      setSincronizando(false);
    }
  };

  const abrirNuevo = () => {
    setEditandoId(null);
    setFormFecha(getHoyLocalYMD());
    setFormTasa(tasaHoy > 0 ? String(tasaHoy) : '');
    setFormFuente('BANCO CENTRAL DE VENEZUELA (BCV)');
    setFormObs('');
    setModalOpen(true);
  };

  const abrirEditar = (item: BcvHistoricoDto) => {
    setEditandoId(item.id || null);
    setFormFecha(String(item.fecha || '').split('T')[0] || getHoyLocalYMD());
    setFormTasa(String(item.tasaDolarBs ?? item.tasa ?? ''));
    setFormFuente(item.fuente || 'BANCO CENTRAL DE VENEZUELA (BCV)');
    setFormObs(item.observacion || '');
    setModalOpen(true);
  };

  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(String(formTasa).replace(',', '.'));
    if (!val || val <= 0) {
      toast.error('Ingresa una tasa válida mayor a 0');
      return;
    }
    setGuardando(true);
    try {
      if (editandoId) {
        await bcvApi.editarTasa(editandoId, {
          fecha: formFecha,
          tasaDolarBs: val,
          fuente: formFuente,
          observacion: formObs,
        });
        toast.success('Tasa BCV actualizada');
      } else {
        await bcvApi.registrarTasa({
          fecha: formFecha,
          tasaDolarBs: val,
          fuente: formFuente,
          observacion: formObs || 'Registro manual desde móvil',
        });
        toast.success('Tasa BCV registrada');
      }
      setModalOpen(false);
      await cargar();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al guardar tasa BCV');
    } finally {
      setGuardando(false);
    }
  };

  const handleEliminar = async (item: BcvHistoricoDto) => {
    if (!item.id) return;
    if (!window.confirm(`¿Eliminar la tasa del ${String(item.fecha).split('T')[0]} (Bs. ${fmtBs(Number(item.tasaDolarBs ?? item.tasa ?? 0))})?`)) return;
    try {
      await bcvApi.eliminarTasa(item.id);
      toast.success('Tasa eliminada');
      await cargar();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudo eliminar la tasa');
    }
  };

  const onChangeUsd = (v: string) => {
    setCalcUsd(v);
    const num = Number(v.replace(',', '.'));
    const rate = tasaCalc || tasaHoy;
    if (!isNaN(num) && rate > 0) setCalcBs((num * rate).toFixed(2));
    else setCalcBs('');
  };

  const onChangeBs = (v: string) => {
    setCalcBs(v);
    const num = Number(v.replace(',', '.'));
    const rate = tasaCalc || tasaHoy;
    if (!isNaN(num) && rate > 0) setCalcUsd((num / rate).toFixed(2));
    else setCalcUsd('');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* Header Navegación */}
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
        <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a' }}>Historial Tasas BCV</div>
        {puedeCrear ? (
          <button
            type="button"
            onClick={abrirNuevo}
            style={{
              background: '#059669',
              color: '#fff',
              border: 'none',
              borderRadius: '10px',
              padding: '7px 11px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            + Nueva
          </button>
        ) : (
          <div style={{ width: '64px' }} />
        )}
      </div>

      {/* Hero Card Tasa Vigente */}
      <div
        style={{
          background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
          borderRadius: '18px',
          padding: '16px',
          color: '#ffffff',
          boxShadow: '0 8px 20px rgba(15,23,42,0.18)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
          <div>
            <div style={{ fontSize: '10.5px', fontWeight: 800, letterSpacing: '0.08em', color: '#94a3b8' }}>
              TASA OFICIAL BCV VIGENTE
            </div>
            <div style={{ fontSize: '26px', fontWeight: 900, color: '#34d399', marginTop: '2px' }}>
              Bs. {tasaHoy > 0 ? fmtBs(tasaHoy) : '—'}
            </div>
            <div style={{ fontSize: '11.5px', color: '#cbd5e1', marginTop: '2px' }}>
              {historial[0]?.fecha ? `Fecha: ${String(historial[0].fecha).split('T')[0]}` : 'Sin registro'}
              {tasaAyer > 0 && (
                <span
                  style={{
                    marginLeft: '8px',
                    padding: '2px 7px',
                    borderRadius: '999px',
                    fontSize: '10.5px',
                    fontWeight: 800,
                    background: deltaPct >= 0 ? 'rgba(245,158,11,0.2)' : 'rgba(16,185,129,0.2)',
                    color: deltaPct >= 0 ? '#fcd34d' : '#6ee7b7',
                  }}
                >
                  {deltaPct >= 0 ? '+' : ''}
                  {deltaPct.toFixed(2)}% vs ayer
                </span>
              )}
            </div>
          </div>
          {puedeCrear && (
            <button
              type="button"
              onClick={handleSincronizar}
              disabled={sincronizando}
              style={{
                background: '#0ea5e9',
                color: '#fff',
                border: 'none',
                borderRadius: '12px',
                padding: '9px 12px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: sincronizando ? 'wait' : 'pointer',
                opacity: sincronizando ? 0.7 : 1,
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <i className={`fa-solid fa-rotate ${sincronizando ? 'fa-spin' : ''}`}></i>
              <span>{sincronizando ? 'Sincr...' : 'Sincronizar'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Calculadora Rápida USD <-> Bs */}
      <div
        style={{
          background: '#ffffff',
          borderRadius: '14px',
          padding: '12px',
          border: '1px solid #e2e8f0',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
          <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>
            <i className="fa-solid fa-calculator text-sky-600" style={{ marginRight: '6px' }}></i>
            Calculadora Rápida (Bs. {fmtBs(tasaCalc || tasaHoy)})
          </span>
          {tasaCalc !== tasaHoy && tasaHoy > 0 && (
            <button
              type="button"
              onClick={() => {
                setTasaCalc(tasaHoy);
                onChangeUsd(calcUsd || '100');
              }}
              style={{ fontSize: '10.5px', fontWeight: 800, color: '#0284c7', background: 'none', border: 'none', cursor: 'pointer' }}
            >
              Usar hoy
            </button>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          <div>
            <label style={{ fontSize: '10px', fontWeight: 800, color: '#64748b' }}>MONTO USD ($)</label>
            <input
              type="number"
              step="0.01"
              value={calcUsd}
              onChange={(e) => onChangeUsd(e.target.value)}
              style={{
                width: '100%',
                marginTop: '3px',
                padding: '8px 10px',
                borderRadius: '10px',
                border: '1.5px solid #cbd5e1',
                fontSize: '14px',
                fontWeight: 800,
                color: '#0f172a',
              }}
            />
          </div>
          <div>
            <label style={{ fontSize: '10px', fontWeight: 800, color: '#64748b' }}>MONTO BS.</label>
            <input
              type="number"
              step="0.01"
              value={calcBs}
              onChange={(e) => onChangeBs(e.target.value)}
              style={{
                width: '100%',
                marginTop: '3px',
                padding: '8px 10px',
                borderRadius: '10px',
                border: '1.5px solid #cbd5e1',
                fontSize: '14px',
                fontWeight: 800,
                color: '#0369a1',
              }}
            />
          </div>
        </div>
      </div>

      {/* Buscador */}
      <input
        type="text"
        placeholder="🔍 Buscar por fecha (2026-12) o tasa..."
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        style={{
          width: '100%',
          padding: '10px 12px',
          borderRadius: '12px',
          border: '1.5px solid #cbd5e1',
          background: '#ffffff',
          fontSize: '13px',
          fontWeight: 600,
        }}
      />

      {/* Lista de Tasas */}
      {cargando ? (
        <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', fontWeight: 700 }}>
          Cargando historial BCV...
        </div>
      ) : filtrados.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', fontWeight: 700 }}>
          Sin tasas registradas para el filtro.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {filtrados.map((item, idx) => {
            const val = Number(item.tasaDolarBs ?? item.tasa ?? 0);
            const fStr = String(item.fecha || '').split('T')[0];
            return (
              <div
                key={item.id || `${fStr}-${idx}`}
                style={{
                  background: '#ffffff',
                  borderRadius: '13px',
                  padding: '11px 13px',
                  border: idx === 0 && !busqueda ? '1.5px solid #10b981' : '1px solid #e2e8f0',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <div
                  style={{ flex: 1, cursor: 'pointer' }}
                  onClick={() => {
                    setTasaCalc(val);
                    const u = Number(String(calcUsd).replace(',', '.')) || 100;
                    setCalcBs((u * val).toFixed(2));
                    toast.info(`Calculadora actualizada con tasa del ${fStr}`);
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a' }}>
                      Bs. {fmtBs(val)}
                    </span>
                    {idx === 0 && !busqueda && (
                      <span
                        style={{
                          fontSize: '9.5px',
                          fontWeight: 900,
                          padding: '2px 7px',
                          borderRadius: '999px',
                          background: '#dcfce7',
                          color: '#166534',
                        }}
                      >
                        VIGENTE
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600, marginTop: '2px' }}>
                    📅 {fStr} • {item.fuente || 'BCV'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {puedeEditar && item.id && (
                    <button
                      type="button"
                      onClick={() => abrirEditar(item)}
                      style={{
                        background: '#eff6ff',
                        color: '#2563eb',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '7px 9px',
                        fontSize: '12px',
                        cursor: 'pointer',
                      }}
                      title="Editar tasa"
                    >
                      <i className="fa-solid fa-pen"></i>
                    </button>
                  )}
                  {puedeEliminar && item.id && (
                    <button
                      type="button"
                      onClick={() => handleEliminar(item)}
                      style={{
                        background: '#fef2f2',
                        color: '#dc2626',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '7px 9px',
                        fontSize: '12px',
                        cursor: 'pointer',
                      }}
                      title="Eliminar tasa"
                    >
                      <i className="fa-solid fa-trash"></i>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Crear / Editar Tasa */}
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
              {editandoId ? 'Editar Tasa BCV' : 'Registrar Tasa BCV Manual'}
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Fecha</label>
              <input
                type="date"
                value={formFecha}
                onChange={(e) => setFormFecha(e.target.value)}
                required
                style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
              />
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Tasa (Bs. por 1 USD)</label>
              <input
                type="number"
                step="0.0001"
                value={formTasa}
                onChange={(e) => setFormTasa(e.target.value)}
                placeholder="Ej. 940.7704"
                required
                style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 800 }}
              />
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Fuente</label>
              <input
                type="text"
                value={formFuente}
                onChange={(e) => setFormFuente(e.target.value)}
                style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
              />
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Observación</label>
              <input
                type="text"
                value={formObs}
                onChange={(e) => setFormObs(e.target.value)}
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
                style={{ flex: 1, padding: '10px', borderRadius: '10px', border: 'none', background: '#059669', color: '#fff', fontWeight: 800, cursor: 'pointer' }}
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
