import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import apiClient from '@/api/client';
import { finanzasApi } from '@/api/finanzas.api';
import { catalogosApi } from '@/api/catalogos.api';
import { sistemaApi } from '@/api/sistema.api';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import { getHoyLocalYMD } from '@/utils/fechaLocal';

interface Props {
  onBack: () => void;
  puedeCrear: boolean;
  puedeEliminar: boolean;
  tasaBcvHoy: number;
}

const fmtUsd = (n: number) =>
  `$${Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtBs = (n: number) =>
  `${Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs`;

export const AdminAdelantosMovilView: React.FC<Props> = ({
  onBack,
  puedeCrear,
  puedeEliminar,
  tasaBcvHoy,
}) => {
  const [adelantos, setAdelantos] = useState<any[]>([]);
  const [fincas, setFincas] = useState<any[]>([]);
  const [usuarios, setUsuarios] = useState<any[]>([]);
  const [ciclos, setCiclos] = useState<any[]>([]);
  const [cargando, setCargando] = useState(true);

  const [tipoFiltro, setTipoFiltro] = useState<'TODOS' | 'FINCA' | 'PERSONAL'>('TODOS');
  const [soloActivos, setSoloActivos] = useState(true);
  const [busqueda, setBusqueda] = useState('');

  // Modal Nuevo Adelanto
  const [modalNuevo, setModalNuevo] = useState(false);
  const [tipoEntidad, setTipoEntidad] = useState<'FINCA' | 'USUARIO'>('FINCA');
  const [entidadId, setEntidadId] = useState<number>(0);
  const [montoUsd, setMontoUsd] = useState('');
  const [montoBs, setMontoBs] = useState('');
  const [cuotas, setCuotas] = useState('1');
  const [semanaInicioId, setSemanaInicioId] = useState<number>(0);
  const [fechaSolicitud, setFechaSolicitud] = useState(getHoyLocalYMD());
  const [obsNuevo, setObsNuevo] = useState('');
  const [guardandoNuevo, setGuardandoNuevo] = useState(false);

  // Modal Abono / Amortización Directa
  const [adelantoAbonar, setAdelantoAbonar] = useState<any | null>(null);
  const [abonoUsd, setAbonoUsd] = useState('');
  const [abonoBs, setAbonoBs] = useState('');
  const [abonoRef, setAbonoRef] = useState('');
  const [abonoMetodo, setAbonoMetodo] = useState('TRANSFERENCIA');
  const [abonoObs, setAbonoObs] = useState('');
  const [guardandoAbono, setGuardandoAbono] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const [adList, adPersList, fList, uList, cList] = await Promise.all([
        finanzasApi.getAdelantos().catch(() => []),
        apiClient.get('/pagos-usuarios/adelantos').then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
        catalogosApi.getFincas(true).catch(() => []),
        sistemaApi.getUsuarios().catch(() => []),
        finanzasApi.getCiclos().catch(() => []),
      ]);
      const porId = new Map<number, any>();
      [...(Array.isArray(adPersList) ? adPersList : []), ...(Array.isArray(adList) ? adList : [])].forEach((a: any) => {
        const id = Number(a.id ?? a.Id ?? 0);
        if (id > 0 && !porId.has(id)) porId.set(id, a);
      });
      setAdelantos(Array.from(porId.values()));
      setFincas(Array.isArray(fList) ? fList : []);
      setUsuarios(Array.isArray(uList) ? uList : []);
      const ciclosArr = Array.isArray(cList) ? cList : [];
      setCiclos(ciclosArr);
      const abierto = ciclosArr.find((c: any) => String(c.estado || '').toUpperCase() === 'ABIERTO');
      if (abierto && semanaInicioId === 0) setSemanaInicioId(Number(abierto.id));
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al cargar adelantos');
    } finally {
      setCargando(false);
    }
  }, [semanaInicioId]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const normalizarAdelanto = (a: any) => {
    const montoTotal = Number(a.montoTotalUSD ?? a.MontoTotalUSD ?? a.montoUSD ?? 0);
    const rawPend = a.montoPendienteUSD ?? a.MontoPendienteUSD ?? a.saldoPendienteUSD ?? a.SaldoPendienteUSD;
    const rawPag = a.montoPagadoUSD ?? a.MontoPagadoUSD;
    const saldoPend =
      rawPend !== undefined && rawPend !== null
        ? Number(rawPend)
        : rawPag !== undefined && rawPag !== null
        ? montoTotal - Number(rawPag)
        : montoTotal;
    const pagado = rawPag !== undefined && rawPag !== null ? Number(rawPag) : Math.max(0, montoTotal - saldoPend);
    const tipoRaw = String(a.tipoEntidad ?? a.TipoEntidad ?? 'FINCA').toUpperCase();
    const esFinca = tipoRaw === 'FINCA' || tipoRaw === 'PROPIETARIO';
    const rawNom = String(a.usuarioNombre ?? a.UsuarioNombre ?? a.entidadNombre ?? a.EntidadNombre ?? a.fincaNombre ?? '').trim();
    const nombre =
      (rawNom && rawNom !== 'S/N' ? rawNom : '') ||
      a.beneficiarioNombre ||
      (esFinca ? fincas.find((f) => Number(f.id) === Number(a.entidadId || a.fincaId))?.nombre : usuarios.find((u) => Number(u.id) === Number(a.entidadId || a.usuarioId))?.nombreCompleto) ||
      `Registro #${a.id}`;
    const estado = String(a.estado ?? a.Estado ?? (saldoPend <= 0.01 ? 'PAGADO' : 'ACTIVO')).toUpperCase();
    return {
      ...a,
      _montoTotal: montoTotal,
      _saldoPend: Math.max(0, saldoPend),
      _pagado: pagado,
      _esFinca: esFinca,
      _nombre: nombre,
      _estado: estado,
      _pct: montoTotal > 0 ? Math.min(100, Math.round((pagado / montoTotal) * 100)) : 100,
    };
  };

  const listaNorm = useMemo(() => adelantos.map(normalizarAdelanto), [adelantos, fincas, usuarios]);

  const kpis = useMemo(() => {
    const activos = listaNorm.filter((a) => a._saldoPend > 0.01 && a._estado !== 'CANCELADO' && a._estado !== 'ANULADO');
    const totalActivo = activos.reduce((s, a) => s + a._montoTotal, 0);
    const totalPendiente = activos.reduce((s, a) => s + a._saldoPend, 0);
    const totalRecuperado = Math.max(0, totalActivo - totalPendiente);
    return { count: activos.length, totalActivo, totalPendiente, totalRecuperado };
  }, [listaNorm]);

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return listaNorm.filter((a) => {
      if (tipoFiltro === 'FINCA' && !a._esFinca) return false;
      if (tipoFiltro === 'PERSONAL' && a._esFinca) return false;
      if (soloActivos && a._saldoPend <= 0.01) return false;
      if (!q) return true;
      return (
        String(a._nombre).toLowerCase().includes(q) ||
        String(a.observacion || a.observaciones || '').toLowerCase().includes(q)
      );
    });
  }, [listaNorm, tipoFiltro, soloActivos, busqueda]);

  const handleCrear = async (e: React.FormEvent) => {
    e.preventDefault();
    const mUsd = Number(String(montoUsd).replace(',', '.'));
    if (!entidadId || !mUsd || mUsd <= 0) {
      toast.error('Selecciona el beneficiario y un monto válido en USD');
      return;
    }
    setGuardandoNuevo(true);
    try {
      if (tipoEntidad === 'USUARIO') {
        await apiClient.post('/pagos-usuarios/adelantos', {
          usuarioId: entidadId,
          montoTotalUSD: mUsd,
          numeroCuotas: Math.max(1, Number(cuotas) || 1),
          observacion: obsNuevo.trim() || 'Adelanto personal desde PWA',
        });
      } else {
        await finanzasApi.crearAdelanto({
          tipoEntidad,
          entidadId,
          fechaSolicitud,
          semanaInicioId: semanaInicioId > 0 ? semanaInicioId : undefined,
          montoTotalUSD: mUsd,
          numeroCuotas: Math.max(1, Number(cuotas) || 1),
          tasaBcvInicial: tasaBcvHoy > 0 ? tasaBcvHoy : undefined,
          observacion: obsNuevo.trim() || undefined,
        });
      }
      toast.success('Adelanto registrado correctamente');
      setModalNuevo(false);
      setMontoUsd('');
      setMontoBs('');
      setObsNuevo('');
      await cargar();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al crear adelanto');
    } finally {
      setGuardandoNuevo(false);
    }
  };

  const handleAbonar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adelantoAbonar) return;
    const mUsd = Number(String(abonoUsd).replace(',', '.'));
    if (!mUsd || mUsd <= 0) {
      toast.error('Ingresa un monto de abono válido');
      return;
    }
    setGuardandoAbono(true);
    try {
      await finanzasApi.registrarAbonoDirecto({
        adelantoId: adelantoAbonar.id,
        montoAbonoUSD: mUsd,
        tasaBcv: tasaBcvHoy > 0 ? tasaBcvHoy : undefined,
        montoAbonoBs: tasaBcvHoy > 0 ? Number((mUsd * tasaBcvHoy).toFixed(2)) : undefined,
        fechaAbono: getHoyLocalYMD(),
        referenciaComprobante: abonoRef.trim() || undefined,
        metodoPago: abonoMetodo,
        observacion: abonoObs.trim() || 'Abono directo desde móvil',
      });
      toast.success(`Abono de ${fmtUsd(mUsd)} aplicado`);
      setAdelantoAbonar(null);
      await cargar();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al registrar abono');
    } finally {
      setGuardandoAbono(false);
    }
  };

  const handleEliminar = async (a: any) => {
    if (!window.confirm(`¿Eliminar el adelanto #${a.id} de ${a._nombre} (${fmtUsd(a._montoTotal)})?`)) return;
    try {
      await finanzasApi.eliminarAdelanto(a.id);
      toast.success('Adelanto eliminado');
      await cargar();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudo eliminar el adelanto');
    }
  };

  const compartirWa = (a: any) => {
    const txt = `📋 *Resumen de Adelanto — TrazaLac*\nBeneficiario: *${a._nombre}*\nMonto Total: ${fmtUsd(a._montoTotal)}\nAmortizado: ${fmtUsd(a._pagado)} (${a._pct}%)\nSaldo Pendiente: *${fmtUsd(a._saldoPend)}*${tasaBcvHoy > 0 ? ` (${fmtBs(a._saldoPend * tasaBcvHoy)})` : ''}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <button
          type="button"
          onClick={onBack}
          style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '7px 12px', fontSize: '12.5px', fontWeight: 800, color: '#0f172a', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
        >
          <i className="fa-solid fa-arrow-left"></i> Gestión
        </button>
        <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>Adelantos y Amortiz.</div>
        {puedeCrear ? (
          <button
            type="button"
            onClick={() => {
              setEntidadId(0);
              setMontoUsd('');
              setMontoBs('');
              setCuotas('1');
              setObsNuevo('');
              setModalNuevo(true);
            }}
            style={{ background: '#d97706', color: '#fff', border: 'none', borderRadius: '10px', padding: '7px 10px', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
          >
            + Adelanto
          </button>
        ) : (
          <div style={{ width: '64px' }} />
        )}
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '7px' }}>
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '12px', padding: '9px' }}>
          <div style={{ fontSize: '9.5px', fontWeight: 800, color: '#92400e' }}>PENDIENTE</div>
          <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#b45309' }}>{fmtUsd(kpis.totalPendiente)}</div>
          <div style={{ fontSize: '10px', color: '#a16207' }}>{kpis.count} activos</div>
        </div>
        <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '12px', padding: '9px' }}>
          <div style={{ fontSize: '9.5px', fontWeight: 800, color: '#065f46' }}>RECUPERADO</div>
          <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#047857' }}>{fmtUsd(kpis.totalRecuperado)}</div>
        </div>
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '9px' }}>
          <div style={{ fontSize: '9.5px', fontWeight: 800, color: '#64748b' }}>PRESTADO</div>
          <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>{fmtUsd(kpis.totalActivo)}</div>
        </div>
      </div>

      {/* Filtros */}
      <div style={{ display: 'flex', gap: '6px' }}>
        {[
          { k: 'TODOS', label: 'Todos' },
          { k: 'FINCA', label: 'Productores' },
          { k: 'PERSONAL', label: 'Personal' },
        ].map((f) => (
          <button
            key={f.k}
            type="button"
            onClick={() => setTipoFiltro(f.k as any)}
            style={{
              flex: 1,
              padding: '7px',
              borderRadius: '10px',
              border: tipoFiltro === f.k ? 'none' : '1px solid #cbd5e1',
              background: tipoFiltro === f.k ? '#0f172a' : '#fff',
              color: tipoFiltro === f.k ? '#fff' : '#475569',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            {f.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setSoloActivos((s) => !s)}
          style={{
            padding: '7px 10px',
            borderRadius: '10px',
            border: '1px solid #cbd5e1',
            background: soloActivos ? '#fef3c7' : '#fff',
            color: soloActivos ? '#92400e' : '#475569',
            fontSize: '11px',
            fontWeight: 800,
            cursor: 'pointer',
          }}
        >
          {soloActivos ? 'Solo deuda' : 'Historial'}
        </button>
      </div>

      <input
        type="text"
        placeholder="🔍 Buscar productor, chofer u observación..."
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        style={{ width: '100%', padding: '10px 12px', borderRadius: '12px', border: '1.5px solid #cbd5e1', background: '#fff', fontSize: '13px' }}
      />

      {cargando ? (
        <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', fontWeight: 700 }}>Cargando adelantos...</div>
      ) : filtrados.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', fontWeight: 700 }}>Sin adelantos para mostrar.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
          {filtrados.slice(0, 80).map((a) => (
            <div
              key={a.id}
              style={{
                background: '#ffffff',
                borderRadius: '14px',
                padding: '12px 14px',
                border: a._saldoPend > 0.01 ? '1px solid #fde68a' : '1px solid #bbf7d0',
                display: 'flex',
                flexDirection: 'column',
                gap: '7px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 900, color: '#0f172a' }}>{a._nombre}</div>
                  <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>
                    {a._esFinca ? '🐄 Productor' : '🚚 Personal'} • {String(a.fechaSolicitud || a.createdAt || '').split('T')[0]} • {a.numeroCuotas || 1} cuota(s)
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '15px', fontWeight: 900, color: a._saldoPend > 0.01 ? '#b45309' : '#059669' }}>
                    {a._saldoPend > 0.01 ? `Resta ${fmtUsd(a._saldoPend)}` : '✓ Saldado'}
                  </div>
                  <div style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 700 }}>
                    de {fmtUsd(a._montoTotal)}
                  </div>
                </div>
              </div>

              {/* Barra progreso */}
              <div style={{ width: '100%', height: '6px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                <div style={{ width: `${a._pct}%`, height: '100%', background: a._saldoPend <= 0.01 ? '#10b981' : '#f59e0b' }} />
              </div>

              {(a.observacion || a.observaciones) && (
                <div style={{ fontSize: '11px', color: '#475569' }}>📝 {a.observacion || a.observaciones}</div>
              )}

              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {puedeCrear && a._saldoPend > 0.01 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAdelantoAbonar(a);
                      setAbonoUsd(String(a._saldoPend.toFixed(2)));
                      setAbonoBs(tasaBcvHoy > 0 ? (a._saldoPend * tasaBcvHoy).toFixed(2) : '');
                      setAbonoRef('');
                      setAbonoObs('');
                    }}
                    style={{ background: '#059669', color: '#fff', border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                  >
                    💵 Abonar / Amortizar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => compartirWa(a)}
                  style={{ background: '#dcfce7', color: '#15803d', border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                >
                  <i className="fa-brands fa-whatsapp"></i> Enviar
                </button>
                {puedeEliminar && (
                  <button
                    type="button"
                    onClick={() => handleEliminar(a)}
                    style={{ background: '#fef2f2', color: '#dc2626', border: 'none', borderRadius: '8px', padding: '6px 9px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                  >
                    🗑️
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal Nuevo Adelanto */}
      {modalNuevo && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.65)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '14px' }}>
          <form onSubmit={handleCrear} style={{ width: '100%', maxWidth: '440px', maxHeight: '90vh', overflowY: 'auto', background: '#fff', borderRadius: '18px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a' }}>Registrar Nuevo Adelanto</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
              {(['FINCA', 'USUARIO'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setTipoEntidad(t);
                    setEntidadId(0);
                  }}
                  style={{
                    padding: '8px',
                    borderRadius: '10px',
                    border: tipoEntidad === t ? 'none' : '1px solid #cbd5e1',
                    background: tipoEntidad === t ? '#0f172a' : '#f8fafc',
                    color: tipoEntidad === t ? '#fff' : '#334155',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {t === 'FINCA' ? '🐄 Productor / Finca' : '🚚 Personal / Chofer'}
                </button>
              ))}
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155', display: 'block', marginBottom: '4px' }}>Beneficiario *</label>
              <SearchableSelect
                options={
                  tipoEntidad === 'FINCA'
                    ? fincas.map((f) => ({ value: f.id, label: f.nombre }))
                    : usuarios.map((u) => ({ value: u.id, label: u.nombreCompleto || u.username }))
                }
                value={entidadId}
                onChange={(v) => setEntidadId(Number(v || 0))}
                placeholder="Buscar beneficiario..."
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label style={{ fontSize: '11px', fontWeight: 800, color: '#334155' }}>Monto USD ($) *</label>
                <input
                  type="number"
                  step="0.01"
                  value={montoUsd}
                  onChange={(e) => {
                    setMontoUsd(e.target.value);
                    const n = Number(e.target.value);
                    setMontoBs(tasaBcvHoy > 0 && n > 0 ? (n * tasaBcvHoy).toFixed(2) : '');
                  }}
                  required
                  style={{ width: '100%', marginTop: '3px', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 800 }}
                />
              </div>
              <div>
                <label style={{ fontSize: '11px', fontWeight: 800, color: '#334155' }}>Equivalente Bs.</label>
                <input
                  type="number"
                  step="0.01"
                  value={montoBs}
                  onChange={(e) => {
                    setMontoBs(e.target.value);
                    const n = Number(e.target.value);
                    if (tasaBcvHoy > 0 && n > 0) setMontoUsd((n / tasaBcvHoy).toFixed(2));
                  }}
                  style={{ width: '100%', marginTop: '3px', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 800, color: '#0369a1' }}
                />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label style={{ fontSize: '11px', fontWeight: 800, color: '#334155' }}>Nro. Cuotas</label>
                <input
                  type="number"
                  min={1}
                  max={52}
                  value={cuotas}
                  onChange={(e) => setCuotas(e.target.value)}
                  style={{ width: '100%', marginTop: '3px', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 800 }}
                />
              </div>
              <div>
                <label style={{ fontSize: '11px', fontWeight: 800, color: '#334155' }}>Fecha</label>
                <input
                  type="date"
                  value={fechaSolicitud}
                  onChange={(e) => setFechaSolicitud(e.target.value)}
                  style={{ width: '100%', marginTop: '3px', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
                />
              </div>
            </div>
            <div>
              <label style={{ fontSize: '11px', fontWeight: 800, color: '#334155', display: 'block', marginBottom: '4px' }}>Semana de Inicio</label>
              <SearchableSelect
                options={ciclos.map((c) => ({ value: c.id, label: `${c.codigo} (${c.estado})` }))}
                value={semanaInicioId}
                onChange={(v) => setSemanaInicioId(Number(v || 0))}
                placeholder="Seleccionar semana..."
              />
            </div>
            <input
              type="text"
              value={obsNuevo}
              onChange={(e) => setObsNuevo(e.target.value)}
              placeholder="Motivo / Observación..."
              style={{ width: '100%', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
            />
            <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
              <button type="button" onClick={() => setModalNuevo(false)} style={{ flex: 1, padding: '10px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 800, cursor: 'pointer' }}>Cancelar</button>
              <button type="submit" disabled={guardandoNuevo} style={{ flex: 1, padding: '10px', borderRadius: '10px', border: 'none', background: '#d97706', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
                {guardandoNuevo ? 'Guardando...' : 'Guardar Adelanto'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Abonar */}
      {adelantoAbonar && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.65)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '14px' }}>
          <form onSubmit={handleAbonar} style={{ width: '100%', maxWidth: '420px', background: '#fff', borderRadius: '18px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a' }}>Abonar a {adelantoAbonar._nombre}</div>
            <div style={{ fontSize: '12px', color: '#b45309', fontWeight: 800 }}>Saldo pendiente: {fmtUsd(adelantoAbonar._saldoPend)}</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label style={{ fontSize: '11px', fontWeight: 800 }}>Monto USD ($)</label>
                <input
                  type="number"
                  step="0.01"
                  value={abonoUsd}
                  onChange={(e) => {
                    setAbonoUsd(e.target.value);
                    const n = Number(e.target.value);
                    setAbonoBs(tasaBcvHoy > 0 && n > 0 ? (n * tasaBcvHoy).toFixed(2) : '');
                  }}
                  required
                  style={{ width: '100%', marginTop: '3px', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 800 }}
                />
              </div>
              <div>
                <label style={{ fontSize: '11px', fontWeight: 800 }}>Monto Bs.</label>
                <input
                  type="number"
                  step="0.01"
                  value={abonoBs}
                  onChange={(e) => {
                    setAbonoBs(e.target.value);
                    const n = Number(e.target.value);
                    if (tasaBcvHoy > 0 && n > 0) setAbonoUsd((n / tasaBcvHoy).toFixed(2));
                  }}
                  style={{ width: '100%', marginTop: '3px', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 800, color: '#0369a1' }}
                />
              </div>
            </div>
            <SearchableSelect
              options={[
                { value: 'TRANSFERENCIA', label: 'Transferencia Bancaria' },
                { value: 'PAGO_MOVIL', label: 'Pago Móvil' },
                { value: 'EFECTIVO_USD', label: 'Efectivo USD' },
                { value: 'ZELLE', label: 'Zelle' },
              ]}
              value={abonoMetodo}
              onChange={(v) => setAbonoMetodo(String(v || 'TRANSFERENCIA'))}
              placeholder="Método de pago..."
            />
            <input type="text" value={abonoRef} onChange={(e) => setAbonoRef(e.target.value)} placeholder="Referencia bancaria (opcional)" style={{ width: '100%', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }} />
            <input type="text" value={abonoObs} onChange={(e) => setAbonoObs(e.target.value)} placeholder="Observación..." style={{ width: '100%', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }} />
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" onClick={() => setAdelantoAbonar(null)} style={{ flex: 1, padding: '10px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 800, cursor: 'pointer' }}>Cancelar</button>
              <button type="submit" disabled={guardandoAbono} style={{ flex: 1, padding: '10px', borderRadius: '10px', border: 'none', background: '#059669', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
                {guardandoAbono ? 'Aplicando...' : 'Aplicar Abono'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
