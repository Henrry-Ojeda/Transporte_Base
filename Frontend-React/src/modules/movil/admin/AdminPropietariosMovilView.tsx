import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { catalogosApi } from '@/api/catalogos.api';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import type { BancoDto, FincaDto, PropietarioDto } from '@/types';

interface Props {
  onBack: () => void;
  puedeCrear: boolean;
  puedeEditar: boolean;
  puedeEliminar: boolean;
}

const limpiarTelefonoWa = (tel?: string) => {
  const digits = String(tel || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `58${digits.slice(1)}`;
  if (digits.length === 10) return `58${digits}`;
  return digits;
};

export const AdminPropietariosMovilView: React.FC<Props> = ({
  onBack,
  puedeCrear,
  puedeEditar,
  puedeEliminar,
}) => {
  const [propietarios, setPropietarios] = useState<PropietarioDto[]>([]);
  const [fincas, setFincas] = useState<FincaDto[]>([]);
  const [bancos, setBancos] = useState<BancoDto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [busqueda, setBusqueda] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [nombre, setNombre] = useState('');
  const [cedula, setCedula] = useState('');
  const [telefono, setTelefono] = useState('');
  const [bancoId, setBancoId] = useState<number>(0);
  const [numeroCuenta, setNumeroCuenta] = useState('');
  const [pagoMovilTel, setPagoMovilTel] = useState('');
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const [propsList, fincasList, bancosList] = await Promise.all([
        catalogosApi.getPropietarios(),
        catalogosApi.getFincas(false).catch(() => []),
        catalogosApi.getBancos().catch(() => []),
      ]);
      setPropietarios(propsList);
      setFincas(fincasList);
      setBancos(bancosList);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al cargar propietarios');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const fincasPorPropietario = useMemo(() => {
    const map = new Map<number, FincaDto[]>();
    fincas.forEach((f) => {
      const pId = Number((f as any).propietarioId || 0);
      if (pId > 0) {
        if (!map.has(pId)) map.set(pId, []);
        map.get(pId)!.push(f);
      }
    });
    return map;
  }, [fincas]);

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return propietarios;
    return propietarios.filter((p) => {
      const n = String(p.nombreCompleto || (p as any).nombre || '').toLowerCase();
      const c = String(p.cedulaRif || (p as any).cedulaRIF || '').toLowerCase();
      const t = String(p.telefono || '').toLowerCase();
      return n.includes(q) || c.includes(q) || t.includes(q);
    });
  }, [propietarios, busqueda]);

  const abrirCrear = () => {
    setEditId(null);
    setNombre('');
    setCedula('');
    setTelefono('');
    setBancoId(0);
    setNumeroCuenta('');
    setPagoMovilTel('');
    setModalOpen(true);
  };

  const abrirEditar = (p: PropietarioDto) => {
    setEditId(p.id);
    setNombre(p.nombreCompleto || (p as any).nombre || '');
    setCedula(p.cedulaRif || (p as any).cedulaRIF || '');
    setTelefono(p.telefono || '');
    setBancoId(Number(p.bancoId || 0));
    setNumeroCuenta(p.numeroCuenta || '');
    setPagoMovilTel(p.pagoMovilTelefono || '');
    setModalOpen(true);
  };

  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nombre.trim()) {
      toast.error('Ingresa el nombre del propietario');
      return;
    }
    setGuardando(true);
    try {
      const payload: any = {
        nombreCompleto: nombre.trim(),
        nombre: nombre.trim(),
        cedulaRif: cedula.trim(),
        cedulaRIF: cedula.trim(),
        telefono: telefono.trim(),
        bancoId: bancoId > 0 ? bancoId : undefined,
        numeroCuenta: numeroCuenta.trim(),
        pagoMovilTelefono: pagoMovilTel.trim(),
      };
      if (editId) {
        await catalogosApi.actualizarPropietario(editId, payload);
        toast.success('Propietario actualizado');
      } else {
        await catalogosApi.crearPropietario(payload);
        toast.success('Propietario registrado');
      }
      setModalOpen(false);
      await cargar();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al guardar propietario');
    } finally {
      setGuardando(false);
    }
  };

  const handleEliminar = async (p: PropietarioDto) => {
    if (!window.confirm(`¿Eliminar al propietario "${p.nombreCompleto || (p as any).nombre}"?`)) return;
    try {
      await catalogosApi.eliminarPropietario(p.id);
      toast.success('Propietario eliminado');
      await cargar();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudo eliminar el propietario');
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
        <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a' }}>Propietarios ({propietarios.length})</div>
        {puedeCrear ? (
          <button
            type="button"
            onClick={abrirCrear}
            style={{ background: '#059669', color: '#fff', border: 'none', borderRadius: '10px', padding: '7px 11px', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
          >
            + Nuevo
          </button>
        ) : (
          <div style={{ width: '64px' }} />
        )}
      </div>

      <input
        type="text"
        placeholder="🔍 Buscar propietario por nombre, cédula/RIF o teléfono..."
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        style={{ width: '100%', padding: '10px 12px', borderRadius: '12px', border: '1.5px solid #cbd5e1', background: '#fff', fontSize: '13px' }}
      />

      {cargando ? (
        <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', fontWeight: 700 }}>
          Cargando propietarios...
        </div>
      ) : filtrados.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', fontWeight: 700 }}>
          Sin propietarios encontrados.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
          {filtrados.map((p) => {
            const nom = p.nombreCompleto || (p as any).nombre || 'Sin nombre';
            const ced = p.cedulaRif || (p as any).cedulaRIF || '';
            const tel = p.telefono || '';
            const wa = limpiarTelefonoWa(tel);
            const susFincas = fincasPorPropietario.get(p.id) || [];
            const bancoNom = bancos.find((b) => b.id === Number(p.bancoId || 0))?.nombre || p.bancoNombre || '';
            return (
              <div
                key={p.id}
                style={{
                  background: '#ffffff',
                  borderRadius: '14px',
                  padding: '12px 14px',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '7px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 900, color: '#0f172a' }}>{nom}</div>
                    <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>
                      {ced ? `🪪 ${ced}` : 'Sin cédula/RIF'} {tel ? `• 📞 ${tel}` : ''}
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: '10.5px',
                      fontWeight: 800,
                      padding: '3px 8px',
                      borderRadius: '999px',
                      background: '#eff6ff',
                      color: '#1d4ed8',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    🐄 {susFincas.length} finca(s)
                  </span>
                </div>

                {susFincas.length > 0 && (
                  <div style={{ fontSize: '11px', color: '#334155', background: '#f8fafc', padding: '6px 9px', borderRadius: '8px' }}>
                    <strong>Fincas:</strong> {susFincas.map((f) => f.nombre).join(', ')}
                  </div>
                )}

                {(bancoNom || p.numeroCuenta || p.pagoMovilTelefono) && (
                  <div style={{ fontSize: '11px', color: '#475569' }}>
                    🏦 {bancoNom || 'Banco'} {p.numeroCuenta ? `• Cta: ${p.numeroCuenta}` : ''} {p.pagoMovilTelefono ? `• PM: ${p.pagoMovilTelefono}` : ''}
                  </div>
                )}

                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '2px' }}>
                  {wa && (
                    <a
                      href={`https://wa.me/${wa}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{ background: '#dcfce7', color: '#15803d', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, textDecoration: 'none' }}
                    >
                      <i className="fa-brands fa-whatsapp"></i> WhatsApp
                    </a>
                  )}
                  {tel && (
                    <a
                      href={`tel:${tel}`}
                      style={{ background: '#f1f5f9', color: '#0f172a', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, textDecoration: 'none' }}
                    >
                      📞 Llamar
                    </a>
                  )}
                  {puedeEditar && (
                    <button
                      type="button"
                      onClick={() => abrirEditar(p)}
                      style={{ background: '#eff6ff', color: '#2563eb', border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                    >
                      ✏️ Editar
                    </button>
                  )}
                  {puedeEliminar && (
                    <button
                      type="button"
                      onClick={() => handleEliminar(p)}
                      style={{ background: '#fef2f2', color: '#dc2626', border: 'none', borderRadius: '8px', padding: '6px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                    >
                      🗑️
                    </button>
                  )}
                </div>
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
              maxWidth: '440px',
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
              {editId ? 'Editar Propietario' : 'Nuevo Propietario'}
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Nombre Completo *</label>
              <input
                type="text"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                required
                style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 700 }}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Cédula / RIF</label>
                <input
                  type="text"
                  value={cedula}
                  onChange={(e) => setCedula(e.target.value)}
                  placeholder="V-12345678"
                  style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
                />
              </div>
              <div>
                <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Teléfono / WhatsApp</label>
                <input
                  type="tel"
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  placeholder="0414..."
                  style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
                />
              </div>
            </div>
            <div>
              <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155', marginBottom: '4px', display: 'block' }}>Banco Principal</label>
              <SearchableSelect
                options={[
                  { value: 0, label: 'Sin banco asignado' },
                  ...bancos.map((b) => ({ value: b.id, label: b.nombre })),
                ]}
                value={bancoId}
                onChange={(v) => setBancoId(Number(v || 0))}
                placeholder="Buscar banco..."
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Nro. Cuenta</label>
                <input
                  type="text"
                  value={numeroCuenta}
                  onChange={(e) => setNumeroCuenta(e.target.value)}
                  style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
                />
              </div>
              <div>
                <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155' }}>Tel. Pago Móvil</label>
                <input
                  type="tel"
                  value={pagoMovilTel}
                  onChange={(e) => setPagoMovilTel(e.target.value)}
                  style={{ width: '100%', marginTop: '4px', padding: '9px 10px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
                />
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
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
