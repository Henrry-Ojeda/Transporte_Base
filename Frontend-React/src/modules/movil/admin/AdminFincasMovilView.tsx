import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { catalogosApi } from '@/api/catalogos.api';
import { operacionesApi } from '@/api/operaciones.api';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import type { FincaDto, PropietarioDto } from '@/types';

interface Props {
  onBack: () => void;
  puedeCrear: boolean;
  puedeEditar: boolean;
  tieneBufala: boolean;
}

export const AdminFincasMovilView: React.FC<Props> = ({
  onBack,
  puedeCrear,
  puedeEditar,
  tieneBufala,
}) => {
  const [fincas, setFincas] = useState<FincaDto[]>([]);
  const [propietarios, setPropietarios] = useState<PropietarioDto[]>([]);
  const [rutas, setRutas] = useState<any[]>([]);
  const [cargando, setCargando] = useState(true);
  const [busqueda, setBusqueda] = useState('');
  const [filtro, setFiltro] = useState<'ACTIVAS' | 'INACTIVAS' | 'SIN_GPS' | 'TODAS'>('ACTIVAS');
  const [capturandoGpsId, setCapturandoGpsId] = useState<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editFinca, setEditFinca] = useState<FincaDto | null>(null);
  const [nombre, setNombre] = useState('');
  const [propietarioId, setPropietarioId] = useState<number>(0);
  const [rutaId, setRutaId] = useState<number>(0);
  const [precioUsd, setPrecioUsd] = useState('0.35');
  const [precioAcida, setPrecioAcida] = useState('0.20');
  const [tipoLecheFinca, setTipoLecheFinca] = useState<'VACA' | 'BUFALA' | 'AMBOS'>('VACA');
  const [precioBufala, setPrecioBufala] = useState('0.50');
  const [activo, setActivo] = useState(true);
  const [latitud, setLatitud] = useState('');
  const [longitud, setLongitud] = useState('');
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const [fList, pList, rList] = await Promise.all([
        catalogosApi.getFincas(false),
        catalogosApi.getPropietarios().catch(() => []),
        operacionesApi.getRutasLogistica().catch(() => []),
      ]);
      setFincas(fList);
      setPropietarios(pList);
      setRutas(Array.isArray(rList) ? rList : []);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al cargar fincas');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const tieneCoords = (f: FincaDto) => {
    const lat = Number((f as any).latitud ?? (f as any).Latitud ?? 0);
    const lng = Number((f as any).longitud ?? (f as any).Longitud ?? 0);
    return !isNaN(lat) && !isNaN(lng) && (Math.abs(lat) > 0.001 || Math.abs(lng) > 0.001);
  };

  const sinGpsCount = useMemo(() => fincas.filter((f) => f.activo !== false && !tieneCoords(f)).length, [fincas]);
  const activasCount = useMemo(() => fincas.filter((f) => f.activo !== false).length, [fincas]);

  const filtradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return fincas.filter((f) => {
      const esAct = f.activo !== false;
      if (filtro === 'ACTIVAS' && !esAct) return false;
      if (filtro === 'INACTIVAS' && esAct) return false;
      if (filtro === 'SIN_GPS' && (!esAct || tieneCoords(f))) return false;
      if (!q) return true;
      return (
        String(f.nombre || '').toLowerCase().includes(q) ||
        String((f as any).propietarioNombre || (f as any).propietario || '').toLowerCase().includes(q) ||
        String(f.codigo || '').toLowerCase().includes(q)
      );
    });
  }, [fincas, filtro, busqueda]);

  const abrirCrear = () => {
    setEditFinca(null);
    setNombre('');
    setPropietarioId(0);
    setRutaId(0);
    setPrecioUsd('0.35');
    setPrecioAcida('0.20');
    setTipoLecheFinca('VACA');
    setPrecioBufala('0.50');
    setActivo(true);
    setLatitud('');
    setLongitud('');
    setModalOpen(true);
  };

  const abrirEditar = (f: FincaDto) => {
    setEditFinca(f);
    setNombre(f.nombre || '');
    setPropietarioId(Number((f as any).propietarioId || 0));
    setRutaId(Number(f.rutaId || 0));
    setPrecioUsd(String(f.precioLitroUSD ?? 0.35));
    setPrecioAcida(String((f as any).precioLitroAcidaUSD ?? 0.2));
    const tl = String((f as any).tipoLeche || '').toUpperCase();
    setTipoLecheFinca(
      Boolean((f as any).tieneDosTiposLeche) || tl === 'AMBOS'
        ? 'AMBOS'
        : tl === 'BUFALA'
          ? 'BUFALA'
          : 'VACA'
    );
    setPrecioBufala(String((f as any).precioBufalaLitroUSD ?? 0.5));
    setActivo(f.activo !== false);
    setLatitud((f as any).latitud != null ? String((f as any).latitud) : '');
    setLongitud((f as any).longitud != null ? String((f as any).longitud) : '');
    setModalOpen(true);
  };

  const capturarGpsEnSitio = (f: FincaDto) => {
    if (!navigator.geolocation) {
      toast.error('Tu navegador no soporta geolocalización');
      return;
    }
    setCapturandoGpsId(f.id);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          await catalogosApi.actualizarFinca(f.id, {
            ...(f as any),
            nombre: f.nombre,
            activo: f.activo !== false,
            latitud: lat,
            longitud: lng,
          });
          toast.success(`📍 GPS guardado en "${f.nombre}" (${lat}, ${lng})`);
          await cargar();
        } catch (err: any) {
          toast.error(err?.response?.data?.message || 'Error al guardar coordenadas');
        } finally {
          setCapturandoGpsId(null);
        }
      },
      () => {
        toast.error('No se pudo obtener tu ubicación GPS. Activa la ubicación del teléfono.');
        setCapturandoGpsId(null);
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  };

  const capturarGpsModal = () => {
    if (!navigator.geolocation) {
      toast.error('Geolocalización no disponible');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitud(pos.coords.latitude.toFixed(6));
        setLongitud(pos.coords.longitude.toFixed(6));
        toast.success('📍 Coordenadas actuales capturadas');
      },
      () => toast.error('No se pudo capturar el GPS'),
      { enableHighAccuracy: true, timeout: 12000 }
    );
  };

  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nombre.trim()) {
      toast.error('Ingresa el nombre de la finca');
      return;
    }
    setGuardando(true);
    try {
      const propObj = propietarios.find((p) => p.id === propietarioId);
      const esDual = tieneBufala && tipoLecheFinca === 'AMBOS';
      const esSoloBufala = tieneBufala && tipoLecheFinca === 'BUFALA';
      const payload: any = {
        ...(editFinca || {}),
        nombre: nombre.trim(),
        propietarioId: propietarioId > 0 ? propietarioId : undefined,
        propietario: propObj?.nombreCompleto || (propObj as any)?.nombre || (editFinca as any)?.propietario || '',
        rutaId: rutaId > 0 ? rutaId : undefined,
        precioLitroUSD: esSoloBufala ? (Number((editFinca as any)?.precioLitroUSD) || 0) : (Number(String(precioUsd).replace(',', '.')) || 0),
        precioLitroAcidaUSD: Number(String(precioAcida).replace(',', '.')) || 0,
        tipoLeche: tieneBufala ? tipoLecheFinca : 'VACA',
        tieneDosTiposLeche: esDual,
        precioBufalaLitroUSD: (esDual || esSoloBufala) ? Number(String(precioBufala).replace(',', '.')) || 0 : undefined,
        activo,
        latitud: latitud.trim() ? Number(latitud) : undefined,
        longitud: longitud.trim() ? Number(longitud) : undefined,
      };
      if (editFinca) {
        await catalogosApi.actualizarFinca(editFinca.id, payload);
        toast.success('Finca actualizada');
      } else {
        await catalogosApi.crearFinca(payload);
        toast.success('Finca creada');
      }
      setModalOpen(false);
      await cargar();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al guardar finca');
    } finally {
      setGuardando(false);
    }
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
        <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a' }}>Fincas ({activasCount})</div>
        {puedeCrear ? (
          <button
            type="button"
            onClick={abrirCrear}
            style={{ background: '#059669', color: '#fff', border: 'none', borderRadius: '10px', padding: '7px 11px', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
          >
            + Finca
          </button>
        ) : (
          <div style={{ width: '64px' }} />
        )}
      </div>

      {/* Filtros */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {[
          { k: 'ACTIVAS', label: `Activas (${activasCount})` },
          { k: 'SIN_GPS', label: `Sin GPS (${sinGpsCount})` },
          { k: 'INACTIVAS', label: 'Inactivas' },
          { k: 'TODAS', label: 'Todas' },
        ].map((f) => (
          <button
            key={f.k}
            type="button"
            onClick={() => setFiltro(f.k as any)}
            style={{
              flex: 1,
              minWidth: '72px',
              padding: '7px 6px',
              borderRadius: '10px',
              border: filtro === f.k ? 'none' : '1px solid #cbd5e1',
              background: filtro === f.k ? '#0f172a' : '#fff',
              color: filtro === f.k ? '#fff' : '#475569',
              fontSize: '11px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            {f.label}
          </button>
        ))}
      </div>

      <input
        type="text"
        placeholder="🔍 Buscar finca por nombre, propietario o código..."
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        style={{ width: '100%', padding: '10px 12px', borderRadius: '12px', border: '1.5px solid #cbd5e1', background: '#fff', fontSize: '13px' }}
      />

      {cargando ? (
        <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', fontWeight: 700 }}>Cargando fincas...</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
          {filtradas.slice(0, 100).map((f) => {
            const gpsOk = tieneCoords(f);
            const rutaNom = rutas.find((r) => Number(r.id) === Number(f.rutaId || 0))?.nombre || f.rutaNombre || 'Sin ruta';
            const propNom = (f as any).propietarioNombre || (f as any).propietario || 'Sin propietario';
            const esAct = f.activo !== false;
            return (
              <div
                key={f.id}
                style={{
                  background: '#ffffff',
                  borderRadius: '14px',
                  padding: '12px 14px',
                  border: esAct ? '1px solid #e2e8f0' : '1px dashed #cbd5e1',
                  opacity: esAct ? 1 : 0.72,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '7px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 900, color: '#0f172a' }}>{f.nombre}</div>
                    <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>
                      👤 {propNom} • 🧭 {rutaNom}
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: '10px',
                      fontWeight: 900,
                      padding: '3px 8px',
                      borderRadius: '999px',
                      background: gpsOk ? '#dcfce7' : '#fef3c7',
                      color: gpsOk ? '#166534' : '#92400e',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {gpsOk ? '📍 GPS OK' : '⚠️ Sin GPS'}
                  </span>
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', fontSize: '11.5px', fontWeight: 800 }}>
                  {(!tieneBufala || String((f as any).tipoLeche || '').toUpperCase() !== 'BUFALA' || Boolean((f as any).tieneDosTiposLeche)) && (
                    <span style={{ color: '#0369a1', background: '#f0f9ff', padding: '3px 8px', borderRadius: '7px' }}>
                      🥛 Vaca: ${Number(f.precioLitroUSD || 0).toFixed(3)}/L
                    </span>
                  )}
                  {tieneBufala && (Boolean((f as any).tieneDosTiposLeche) || String((f as any).tipoLeche || '').toUpperCase() === 'BUFALA') && (
                    <span style={{ color: '#6d28d9', background: '#f5f3ff', padding: '3px 8px', borderRadius: '7px' }}>
                      🐃 Búfala: ${Number((f as any).precioBufalaLitroUSD || 0).toFixed(3)}/L
                    </span>
                  )}
                  {!esAct && (
                    <span style={{ color: '#991b1b', background: '#fee2e2', padding: '3px 8px', borderRadius: '7px' }}>
                      INACTIVA
                    </span>
                  )}
                </div>

                {puedeEditar && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => abrirEditar(f)}
                      style={{ background: '#eff6ff', color: '#2563eb', border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                    >
                      ✏️ Editar
                    </button>
                    <button
                      type="button"
                      disabled={capturandoGpsId === f.id}
                      onClick={() => capturarGpsEnSitio(f)}
                      style={{ background: '#ecfdf5', color: '#047857', border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                    >
                      {capturandoGpsId === f.id ? '⏳ GPS...' : '📍 Fijar GPS Aquí'}
                    </button>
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
            padding: '14px',
          }}
        >
          <form
            onSubmit={handleGuardar}
            style={{
              width: '100%',
              maxWidth: '450px',
              maxHeight: '90vh',
              overflowY: 'auto',
              background: '#ffffff',
              borderRadius: '18px',
              padding: '18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a' }}>
              {editFinca ? `Editar ${editFinca.nombre}` : 'Nueva Finca'}
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Nombre de la Finca *</label>
              <input
                type="text"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                required
                style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 700 }}
              />
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155', marginBottom: '4px', display: 'block' }}>Propietario</label>
              <SearchableSelect
                options={[
                  { value: 0, label: 'Sin propietario asignado' },
                  ...propietarios.map((p) => ({ value: p.id, label: p.nombreCompleto || (p as any).nombre || `Propietario #${p.id}` })),
                ]}
                value={propietarioId}
                onChange={(v) => setPropietarioId(Number(v || 0))}
                placeholder="Buscar propietario..."
              />
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155', marginBottom: '4px', display: 'block' }}>Ruta Logística</label>
              <SearchableSelect
                options={[
                  { value: 0, label: 'Sin ruta asignada' },
                  ...rutas.map((r) => ({ value: r.id, label: r.nombre })),
                ]}
                value={rutaId}
                onChange={(v) => setRutaId(Number(v || 0))}
                placeholder="Buscar ruta..."
              />
            </div>
            {tieneBufala && (
              <div style={{ background: '#f5f3ff', padding: '10px', borderRadius: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#5b21b6' }}>Tipo de Leche de la Finca</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                  {([
                    { k: 'VACA', lbl: '🥛 Solo Vaca' },
                    { k: 'BUFALA', lbl: '🐃 Solo Búfala' },
                    { k: 'AMBOS', lbl: '🥛+🐃 Dual' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.k}
                      type="button"
                      onClick={() => setTipoLecheFinca(opt.k)}
                      style={{
                        padding: '7px 4px',
                        borderRadius: '8px',
                        border: tipoLecheFinca === opt.k ? '2px solid #7c3aed' : '1px solid #d8b4fe',
                        background: tipoLecheFinca === opt.k ? '#ede9fe' : '#ffffff',
                        color: tipoLecheFinca === opt.k ? '#5b21b6' : '#475569',
                        fontWeight: 800,
                        fontSize: '11px',
                        cursor: 'pointer',
                      }}
                    >
                      {opt.lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              {(!tieneBufala || tipoLecheFinca !== 'BUFALA') && (
                <div>
                  <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Precio Vaca ($/L)</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={precioUsd}
                    onChange={(e) => setPrecioUsd(e.target.value)}
                    style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 800 }}
                  />
                </div>
              )}
              {tieneBufala && (tipoLecheFinca === 'BUFALA' || tipoLecheFinca === 'AMBOS') && (
                <div>
                  <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#5b21b6' }}>🐃 Precio Búfala ($/L)</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={precioBufala}
                    onChange={(e) => setPrecioBufala(e.target.value)}
                    style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #c4b5fd', fontWeight: 800 }}
                  />
                </div>
              )}
              <div>
                <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Precio Ácida ($/L)</label>
                <input
                  type="number"
                  step="0.0001"
                  value={precioAcida}
                  onChange={(e) => setPrecioAcida(e.target.value)}
                  style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 800 }}
                />
              </div>
            </div>
            <div style={{ background: '#f0fdf4', padding: '10px', borderRadius: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#166534' }}>Coordenadas GPS</span>
                <button
                  type="button"
                  onClick={capturarGpsModal}
                  style={{ background: '#059669', color: '#fff', border: 'none', borderRadius: '8px', padding: '5px 9px', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
                >
                  📍 Capturar Aquí
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <input
                  type="text"
                  value={latitud}
                  onChange={(e) => setLatitud(e.target.value)}
                  placeholder="Latitud"
                  style={{ padding: '7px 9px', borderRadius: '8px', border: '1px solid #86efac', fontSize: '12px' }}
                />
                <input
                  type="text"
                  value={longitud}
                  onChange={(e) => setLongitud(e.target.value)}
                  placeholder="Longitud"
                  style={{ padding: '7px 9px', borderRadius: '8px', border: '1px solid #86efac', fontSize: '12px' }}
                />
              </div>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 800, color: '#0f172a' }}>
              <input type="checkbox" checked={activo} onChange={(e) => setActivo(e.target.checked)} />
              Finca Activa
            </label>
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
