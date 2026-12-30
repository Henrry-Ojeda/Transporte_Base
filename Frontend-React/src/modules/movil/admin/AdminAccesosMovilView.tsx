import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import apiClient from '@/api/client';
import { sistemaApi } from '@/api/sistema.api';

interface Props {
  onBack: () => void;
  empresaNombre?: string;
}

interface CodigoGenerado {
  codigo: string;
  fechaExpiracion?: string;
  nombreCompleto: string;
  username: string;
  rol: string;
  empresaCodigo?: string;
  empresaNombre?: string;
  telefono?: string;
}

const getBadgeRol = (rolRaw?: string | null) => {
  const r = String(rolRaw || '').toUpperCase();
  if (r.includes('SUPER') || r.includes('ADMIN')) return { bg: '#eff6ff', fg: '#1d4ed8', border: '#bfdbfe' };
  if (r.includes('CHOFER') || r.includes('CONDUC')) return { bg: '#fffbeb', fg: '#b45309', border: '#fde68a' };
  if (r.includes('RECEPT')) return { bg: '#ecfdf5', fg: '#047857', border: '#a7f3d0' };
  if (r.includes('TALLER') || r.includes('MEC')) return { bg: '#f5f3ff', fg: '#6d28d9', border: '#ddd6fe' };
  return { bg: '#f1f5f9', fg: '#334155', border: '#cbd5e1' };
};

const formatearCodigo = (codigo: string) => {
  const clean = String(codigo || '').replace(/\D/g, '');
  return clean.length === 6 ? `${clean.slice(0, 3)} ${clean.slice(3)}` : clean;
};

const normalizarTelefonoWa = (raw?: string | null) => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('58')) return digits;
  return `58${digits.replace(/^0+/, '')}`;
};

export const AdminAccesosMovilView: React.FC<Props> = ({ onBack, empresaNombre = 'TrazaLac' }) => {
  const [usuarios, setUsuarios] = useState<any[]>([]);
  const [cargando, setCargando] = useState(true);
  const [busqueda, setBusqueda] = useState('');
  const [filtroRol, setFiltroRol] = useState<string>('TODOS');
  const [soloActivos, setSoloActivos] = useState<boolean>(true);
  const [generandoId, setGenerandoId] = useState<number | null>(null);
  const [modalCodigo, setModalCodigo] = useState<CodigoGenerado | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const list = await sistemaApi.getUsuarios();
      setUsuarios(Array.isArray(list) ? list : []);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudo cargar la lista de usuarios');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const rolesDisponibles = useMemo(() => {
    const set = new Set<string>();
    usuarios.forEach((u) => {
      const r = String(u.rol || '').trim().toUpperCase();
      if (r) set.add(r);
    });
    return ['TODOS', ...Array.from(set).sort()];
  }, [usuarios]);

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return usuarios.filter((u) => {
      const act = u.activo !== false;
      if (soloActivos && !act) return false;
      const rol = String(u.rol || '').trim().toUpperCase();
      if (filtroRol !== 'TODOS' && rol !== filtroRol) return false;
      if (!q) return true;
      return (
        String(u.nombreCompleto || '').toLowerCase().includes(q) ||
        String(u.username || '').toLowerCase().includes(q) ||
        rol.toLowerCase().includes(q) ||
        String(u.vehiculoPlaca || u.camion?.placa || '').toLowerCase().includes(q)
      );
    });
  }, [usuarios, busqueda, filtroRol, soloActivos]);

  const generarCodigo = async (u: any) => {
    if (u.activo === false) {
      toast.warning('Este usuario está inactivo. Actívalo primero para generar código.');
      return;
    }
    setGenerandoId(Number(u.id));
    try {
      const res = await apiClient.post('/auth/generar-vinculacion', { usuarioId: Number(u.id) });
      const data = res.data || {};
      setModalCodigo({
        codigo: String(data.codigo || ''),
        fechaExpiracion: data.fechaExpiracion,
        nombreCompleto: data.nombreCompleto || u.nombreCompleto || u.username,
        username: data.username || u.username,
        rol: data.rol || u.rol || '',
        empresaCodigo: data.empresaCodigo,
        empresaNombre: data.empresaNombre || empresaNombre,
        telefono: u.telefono || u.telefonoPagoMovil || '',
      });
      toast.success(`Código generado para ${u.nombreCompleto || u.username}`);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudo generar el código (requiere rol Admin)');
    } finally {
      setGenerandoId(null);
    }
  };

  const construirMensaje = (c: CodigoGenerado) => {
    const apkUrl = `${window.location.origin}/descargar-app`;
    const pwaUrl = `${window.location.origin}/movil`;
    return (
      `🔑 *Acceso Móvil — ${c.empresaNombre || empresaNombre}*\n\n` +
      `👤 Usuario: *${c.nombreCompleto}* (${c.rol})\n` +
      `🔢 Código de 6 dígitos: *${formatearCodigo(c.codigo)}*\n` +
      `⏳ Vigencia: 48 horas (un solo uso)\n\n` +
      `📲 App Android: ${apkUrl}\n` +
      `🌐 App Web (PWA): ${pwaUrl}`
    );
  };

  const copiarCodigo = async (c: CodigoGenerado, completo = false) => {
    const txt = completo ? construirMensaje(c) : c.codigo;
    try {
      await navigator.clipboard.writeText(txt);
      toast.success(completo ? 'Mensaje completo copiado' : `Código ${c.codigo} copiado`);
    } catch {
      toast.info(`Código: ${c.codigo}`);
    }
  };

  const enviarWhatsApp = (c: CodigoGenerado) => {
    const msg = construirMensaje(c);
    const phone = normalizarTelefonoWa(c.telefono);
    const url = phone
      ? `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(msg)}`
      : `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <button
          type="button"
          onClick={onBack}
          style={{
            background: '#ffffff',
            border: '1.5px solid #cbd5e1',
            borderRadius: '11px',
            padding: '7px 12px',
            fontWeight: 800,
            fontSize: '12.5px',
            color: '#0f172a',
            cursor: 'pointer',
          }}
        >
          ← Gestión
        </button>
        <div style={{ fontWeight: 900, fontSize: '15.5px', color: '#0f172a' }}>📱 Accesos Móviles</div>
        <button
          type="button"
          onClick={cargar}
          style={{
            background: '#ffffff',
            border: '1.5px solid #cbd5e1',
            borderRadius: '11px',
            padding: '7px 10px',
            cursor: 'pointer',
            color: '#0f172a',
          }}
          title="Recargar"
        >
          <i className={`fa-solid fa-rotate ${cargando ? 'fa-spin' : ''}`}></i>
        </button>
      </div>

      {/* Banner informativo */}
      <div
        style={{
          background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
          borderRadius: '15px',
          padding: '13px 14px',
          color: '#ffffff',
        }}
      >
        <div style={{ fontSize: '10px', fontWeight: 800, color: '#38bdf8', letterSpacing: '0.07em' }}>
          VINCULACIÓN DE DISPOSITIVOS (PIN 6 DÍGITOS)
        </div>
        <div style={{ fontSize: '12px', color: '#cbd5e1', marginTop: '3px', lineHeight: 1.4 }}>
          Genera un código único (vigencia 48h) para vincular la App Android o la PWA de cualquier usuario.
        </div>
      </div>

      {/* Buscador + Solo Activos */}
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        <input
          type="text"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar chofer, usuario, rol o placa..."
          style={{
            flex: 1,
            padding: '9px 12px',
            borderRadius: '11px',
            border: '1.5px solid #cbd5e1',
            fontSize: '13px',
            background: '#ffffff',
          }}
        />
        <button
          type="button"
          onClick={() => setSoloActivos((v) => !v)}
          style={{
            padding: '9px 10px',
            borderRadius: '11px',
            border: `1.5px solid ${soloActivos ? '#059669' : '#cbd5e1'}`,
            background: soloActivos ? '#ecfdf5' : '#ffffff',
            color: soloActivos ? '#065f46' : '#475569',
            fontWeight: 800,
            fontSize: '11.5px',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          {soloActivos ? '✓ Activos' : 'Todos'}
        </button>
      </div>

      {/* Chips dinámicos de Rol */}
      <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
        {rolesDisponibles.map((r) => {
          const active = filtroRol === r;
          return (
            <button
              key={r}
              type="button"
              onClick={() => setFiltroRol(r)}
              style={{
                padding: '6px 11px',
                borderRadius: '999px',
                border: active ? '1.5px solid #0f172a' : '1px solid #cbd5e1',
                background: active ? '#0f172a' : '#ffffff',
                color: active ? '#ffffff' : '#475569',
                fontWeight: 800,
                fontSize: '11px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {r === 'TODOS' ? `Todos (${usuarios.length})` : r}
            </button>
          );
        })}
      </div>

      {/* Lista de usuarios */}
      {cargando ? (
        <div style={{ textAlign: 'center', padding: '28px', color: '#64748b', fontWeight: 700 }}>
          Cargando usuarios...
        </div>
      ) : filtrados.length === 0 ? (
        <div
          style={{
            textAlign: 'center',
            padding: '24px',
            background: '#ffffff',
            borderRadius: '14px',
            border: '1px solid #e2e8f0',
            color: '#64748b',
            fontWeight: 700,
          }}
        >
          No se encontraron usuarios.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {filtrados.map((u) => {
            const act = u.activo !== false;
            const badge = getBadgeRol(u.rol);
            const placa = u.vehiculoPlaca || u.camion?.placa || '';
            const cargandoEste = generandoId === Number(u.id);

            return (
              <div
                key={u.id}
                style={{
                  background: '#ffffff',
                  borderRadius: '14px',
                  padding: '12px',
                  border: `1.5px solid ${act ? '#e2e8f0' : '#fecaca'}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '13.5px', fontWeight: 900, color: '#0f172a' }}>
                      {u.nombreCompleto || u.username}
                    </span>
                    <span
                      style={{
                        fontSize: '9.5px',
                        fontWeight: 900,
                        padding: '2px 7px',
                        borderRadius: '999px',
                        background: badge.bg,
                        color: badge.fg,
                        border: `1px solid ${badge.border}`,
                      }}
                    >
                      {String(u.rol || 'SIN ROL').toUpperCase()}
                    </span>
                    {!act && (
                      <span style={{ fontSize: '9.5px', fontWeight: 900, padding: '2px 6px', borderRadius: '999px', background: '#fee2e2', color: '#991b1b' }}>
                        INACTIVO
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                    @{u.username}
                    {placa ? ` · 🚛 ${placa}` : ''}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!act || cargandoEste}
                  onClick={() => generarCodigo(u)}
                  style={{
                    padding: '9px 12px',
                    borderRadius: '10px',
                    border: 'none',
                    background: !act ? '#cbd5e1' : 'linear-gradient(135deg, #0284c7, #0369a1)',
                    color: '#ffffff',
                    fontWeight: 900,
                    fontSize: '11.5px',
                    cursor: !act || cargandoEste ? 'not-allowed' : 'pointer',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {cargandoEste ? '⏳...' : '🔑 Código'}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Código Generado */}
      {modalCodigo && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.72)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
          onClick={() => setModalCodigo(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              width: '100%',
              maxWidth: '390px',
              borderRadius: '20px',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
              textAlign: 'center',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '12px', fontWeight: 900, color: '#0284c7' }}>🔑 CÓDIGO DE ACCESO MÓVIL</span>
              <button
                type="button"
                onClick={() => setModalCodigo(null)}
                style={{ background: '#f1f5f9', border: 'none', borderRadius: '8px', width: '28px', height: '28px', fontWeight: 900, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div>
              <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a' }}>{modalCodigo.nombreCompleto}</div>
              <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 700 }}>
                @{modalCodigo.username} · {modalCodigo.rol}
              </div>
            </div>

            <div
              style={{
                background: '#0f172a',
                borderRadius: '16px',
                padding: '18px 12px',
                border: '2px solid #10b981',
              }}
            >
              <div style={{ fontSize: '10px', fontWeight: 800, color: '#6ee7b7', letterSpacing: '0.1em' }}>
                INGRESA ESTE PIN EN LA APP (VIGENCIA 48H)
              </div>
              <div style={{ fontSize: '34px', fontWeight: 900, color: '#ffffff', letterSpacing: '6px', marginTop: '4px' }}>
                {formatearCodigo(modalCodigo.codigo)}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <button
                type="button"
                onClick={() => copiarCodigo(modalCodigo, false)}
                style={{
                  padding: '11px',
                  borderRadius: '11px',
                  border: '1.5px solid #cbd5e1',
                  background: '#f8fafc',
                  color: '#0f172a',
                  fontWeight: 800,
                  fontSize: '12.5px',
                  cursor: 'pointer',
                }}
              >
                📋 Copiar PIN
              </button>
              <button
                type="button"
                onClick={() => enviarWhatsApp(modalCodigo)}
                style={{
                  padding: '11px',
                  borderRadius: '11px',
                  border: 'none',
                  background: '#16a34a',
                  color: '#ffffff',
                  fontWeight: 900,
                  fontSize: '12.5px',
                  cursor: 'pointer',
                }}
              >
                📲 WhatsApp
              </button>
            </div>

            <button
              type="button"
              onClick={() => copiarCodigo(modalCodigo, true)}
              style={{
                padding: '10px',
                borderRadius: '11px',
                border: 'none',
                background: '#eff6ff',
                color: '#1d4ed8',
                fontWeight: 800,
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              📄 Copiar mensaje completo con links
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
