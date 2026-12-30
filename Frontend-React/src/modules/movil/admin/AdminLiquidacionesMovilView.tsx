import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { finanzasApi } from '@/api/finanzas.api';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import type { CicloSemanalDto, DetalleDiarioLiquidacionDto, PreliquidacionFincaDto } from '@/types';

interface Props {
  onBack: () => void;
  puedeEditar: boolean;
  tieneBufala: boolean;
  empresaNombre?: string;
}

const fmtUsd = (n: number) =>
  `$${Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtBs = (n: number) =>
  `${Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs`;

const fmtLts = (n: number) => `${Number(n || 0).toLocaleString('es-VE')} L`;

const fmtFecha = (iso?: string) => {
  if (!iso) return '—';
  const base = String(iso).split('T')[0];
  const [y, m, d] = base.split('-');
  return y && m && d ? `${d}/${m}/${y}` : base;
};

export const AdminLiquidacionesMovilView: React.FC<Props> = ({
  onBack,
  puedeEditar,
  tieneBufala,
  empresaNombre = 'TrazaLac',
}) => {
  const [ciclos, setCiclos] = useState<CicloSemanalDto[]>([]);
  const [cicloId, setCicloId] = useState<number>(0);
  const [fincas, setFincas] = useState<PreliquidacionFincaDto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [cargandoLista, setCargandoLista] = useState(false);

  const [filtroEstado, setFiltroEstado] = useState<'TODOS' | 'PENDIENTES' | 'PAGADAS'>('TODOS');
  const [filtroBanco, setFiltroBanco] = useState<string>('TODOS');
  const [busqueda, setBusqueda] = useState('');

  // Ficha detalle
  const [fincaSel, setFincaSel] = useState<PreliquidacionFincaDto | null>(null);
  const [detalleDiario, setDetalleDiario] = useState<DetalleDiarioLiquidacionDto[]>([]);
  const [cargandoDetalle, setCargandoDetalle] = useState(false);

  // Modal Pagar / Revertir
  const [modalAccion, setModalAccion] = useState<null | 'PAGAR' | 'REVERTIR' | 'TASA'>(null);
  const [tipoLecheAccion, setTipoLecheAccion] = useState<'AMBOS' | 'VACA' | 'BUFALA'>('AMBOS');
  const [referenciaInput, setReferenciaInput] = useState('');
  const [nuevaTasaInput, setNuevaTasaInput] = useState('');
  const [procesando, setProcesando] = useState(false);

  const cargarCiclos = useCallback(async () => {
    setCargando(true);
    try {
      const list = await finanzasApi.getCiclos();
      const ordenados = [...(Array.isArray(list) ? list : [])].sort((a, b) => (b.id || 0) - (a.id || 0));
      setCiclos(ordenados);
      const activo = ordenados.find((c) => String(c.estado || '').toUpperCase() === 'ABIERTO') || ordenados[0];
      if (activo?.id) setCicloId(activo.id);
    } catch {
      toast.error('No se pudieron cargar las semanas operativas');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargarCiclos();
  }, [cargarCiclos]);

  const cargarPreliquidacion = useCallback(async (cId: number) => {
    if (!cId) return;
    setCargandoLista(true);
    try {
      const rows = await finanzasApi.getPreliquidacion(cId);
      setFincas(Array.isArray(rows) ? rows : []);
    } catch {
      toast.error('Error al cargar liquidación de la semana');
      setFincas([]);
    } finally {
      setCargandoLista(false);
    }
  }, []);

  useEffect(() => {
    if (cicloId > 0) cargarPreliquidacion(cicloId);
  }, [cicloId, cargarPreliquidacion]);

  const abrirDetalleFinca = async (f: PreliquidacionFincaDto) => {
    setFincaSel(f);
    setDetalleDiario([]);
    setCargandoDetalle(true);
    try {
      const det = await finanzasApi.getDetalleDiarioPreliquidacion(f.fincaId, cicloId);
      setDetalleDiario(Array.isArray(det) ? det : []);
    } catch {
      setDetalleDiario([]);
    } finally {
      setCargandoDetalle(false);
    }
  };

  const cicloActual = useMemo(() => ciclos.find((c) => c.id === cicloId), [ciclos, cicloId]);

  const bancosDisponibles = useMemo(() => {
    const set = new Set<string>();
    fincas.forEach((f) => {
      const b = String(f.bancoNombre || '').trim();
      if (b) set.add(b);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [fincas]);

  const resumen = useMemo(() => {
    let totalLitros = 0;
    let totalNetoUSD = 0;
    let totalNetoBs = 0;
    let pendienteUSD = 0;
    let pagadas = 0;
    let pendientes = 0;
    let tasaRef = 0;
    fincas.forEach((f) => {
      const netoF = Number(f.totalNetoUSD || 0);
      totalLitros += Number(f.totalLitros || 0);
      totalNetoUSD += netoF;
      totalNetoBs += Number(f.totalNetoBs || 0);
      if (!tasaRef && Number(f.tasaBCV || 0) > 0) tasaRef = Number(f.tasaBCV);
      if (f.pagado && !f.esPagadoParcial) {
        pagadas++;
      } else {
        pendientes++;
        if (f.esPagadoParcial || f.esPagadoVaca || f.esPagadoBufala) {
          const netoVaca = Math.max(0, Number(f.totalVacaUSD || 0) - Number(f.totalAdelantosUSD || 0));
          const netoBufala = Math.max(0, Number(f.totalBufalaUSD || 0));
          const pagadoParc = (f.esPagadoVaca ? netoVaca : 0) + (f.esPagadoBufala ? netoBufala : 0);
          pendienteUSD += Math.max(0, Math.round((netoF - Math.min(netoF, pagadoParc)) * 100) / 100);
        } else {
          pendienteUSD += netoF;
        }
      }
    });
    return { totalLitros, totalNetoUSD, totalNetoBs, pendienteUSD, pagadas, pendientes, tasaRef };
  }, [fincas]);

  const fincasFiltradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return fincas.filter((f) => {
      if (filtroEstado === 'PAGADAS' && (!f.pagado || f.esPagadoParcial)) return false;
      if (filtroEstado === 'PENDIENTES' && f.pagado && !f.esPagadoParcial) return false;
      if (filtroBanco !== 'TODOS' && String(f.bancoNombre || '').trim() !== filtroBanco) return false;
      if (!q) return true;
      return (
        String(f.fincaNombre || '').toLowerCase().includes(q) ||
        String(f.propietarioNombre || '').toLowerCase().includes(q) ||
        String(f.bancoNombre || '').toLowerCase().includes(q)
      );
    });
  }, [fincas, filtroEstado, filtroBanco, busqueda]);

  const tieneVacaYBufala = (f: PreliquidacionFincaDto) =>
    tieneBufala && Number(f.totalLitrosVaca || 0) > 0 && Number(f.totalLitrosBufala || 0) > 0;

  const abrirModalPagar = (f: PreliquidacionFincaDto) => {
    setReferenciaInput(f.referenciaPago || '');
    if (tieneVacaYBufala(f)) {
      if (f.esPagadoVaca && !f.esPagadoBufala) setTipoLecheAccion('BUFALA');
      else if (f.esPagadoBufala && !f.esPagadoVaca) setTipoLecheAccion('VACA');
      else setTipoLecheAccion('AMBOS');
    } else if (tieneBufala && Number(f.totalLitrosBufala || 0) > 0 && Number(f.totalLitrosVaca || 0) === 0) {
      setTipoLecheAccion('BUFALA');
    } else {
      setTipoLecheAccion('VACA');
    }
    setModalAccion('PAGAR');
  };

  const abrirModalRevertir = (f: PreliquidacionFincaDto) => {
    setReferenciaInput('');
    if (tieneVacaYBufala(f)) {
      if (f.esPagadoVaca && f.esPagadoBufala) setTipoLecheAccion('AMBOS');
      else if (f.esPagadoBufala) setTipoLecheAccion('BUFALA');
      else setTipoLecheAccion('VACA');
    } else {
      setTipoLecheAccion('AMBOS');
    }
    setModalAccion('REVERTIR');
  };

  const ejecutarPago = async () => {
    if (!fincaSel || !cicloId) return;
    setProcesando(true);
    try {
      const tipoEnviar = tieneVacaYBufala(fincaSel) ? tipoLecheAccion : undefined;
      await finanzasApi.pagarPreliquidacion({
        fincaId: fincaSel.fincaId,
        cicloId,
        referenciaPago: referenciaInput.trim() || `Pago móvil ${new Date().toLocaleDateString('es-VE')}`,
        montoUSD: Number(fincaSel.totalNetoUSD || 0),
        montoBs: Number(fincaSel.totalNetoBs || 0),
        tasaBCV: Number(fincaSel.tasaBCV || resumen.tasaRef || 0),
        tipoLeche: tipoEnviar,
      });
      toast.success(`✅ Pago registrado para ${fincaSel.fincaNombre}`);
      setModalAccion(null);
      setFincaSel(null);
      await cargarPreliquidacion(cicloId);
    } catch (err: any) {
      toast.error(err?.response?.data?.mensaje || err?.response?.data?.message || 'Error al registrar pago');
    } finally {
      setProcesando(false);
    }
  };

  const ejecutarReversion = async () => {
    if (!fincaSel || !cicloId) return;
    setProcesando(true);
    try {
      const tipoEnviar = tieneVacaYBufala(fincaSel) && tipoLecheAccion !== 'AMBOS' ? tipoLecheAccion : undefined;
      await finanzasApi.revertirPagoPreliquidacion({
        fincaId: fincaSel.fincaId,
        cicloId,
        observacion: referenciaInput.trim() || 'Reversión desde App Móvil PWA',
        tipoLeche: tipoEnviar,
      });
      toast.success(`↩️ Pago revertido para ${fincaSel.fincaNombre}`);
      setModalAccion(null);
      setFincaSel(null);
      await cargarPreliquidacion(cicloId);
    } catch (err: any) {
      toast.error(err?.response?.data?.mensaje || err?.response?.data?.message || 'Error al revertir pago');
    } finally {
      setProcesando(false);
    }
  };

  const ejecutarActualizarTasa = async () => {
    const val = Number(String(nuevaTasaInput).replace(',', '.'));
    if (!val || val <= 0 || !cicloId) {
      toast.error('Ingresa una tasa BCV válida mayor a 0');
      return;
    }
    setProcesando(true);
    try {
      const resp = await finanzasApi.actualizarTasaPendientes(cicloId, val);
      toast.success(resp?.mensaje || resp?.message || `Tasa actualizada a Bs. ${val}`);
      setModalAccion(null);
      await cargarPreliquidacion(cicloId);
    } catch (err: any) {
      toast.error(err?.response?.data?.mensaje || err?.response?.data?.message || 'Error al actualizar tasa');
    } finally {
      setProcesando(false);
    }
  };

  const compartirWhatsApp = (f: PreliquidacionFincaDto) => {
    const semTxt = cicloActual ? `${cicloActual.codigo} (${fmtFecha(cicloActual.fechaInicio)} al ${fmtFecha(cicloActual.fechaFin)})` : `Semana #${cicloId}`;
    const lineasDet =
      detalleDiario.length > 0
        ? '\n📅 *Detalle Diario:*\n' +
          detalleDiario
            .map((d) => {
              const partes: string[] = [];
              if (d.litrosVaca > 0) partes.push(`Vaca ${d.litrosVaca}L`);
              if (tieneBufala && d.litrosBufala > 0) partes.push(`Búfala ${d.litrosBufala}L`);
              if (d.litrosAcida > 0) partes.push(`Ácida ${d.litrosAcida}L`);
              return `• ${fmtFecha(d.fecha)}: ${partes.join(' · ')} (${fmtUsd(d.totalDiaUSD)})`;
            })
            .join('\n')
        : '';

    const texto =
      `🧾 *COMPROBANTE DE LIQUIDACIÓN*\n` +
      `🏢 *${empresaNombre}*\n` +
      `📆 ${semTxt}\n` +
      `🏡 Finca: *${f.fincaNombre}*\n` +
      `👤 Productor: ${f.propietarioNombre || 'N/A'}\n` +
      `💧 Total Litros: *${fmtLts(f.totalLitros)}*` +
      (tieneBufala && Number(f.totalLitrosBufala || 0) > 0
        ? ` (Vaca: ${f.totalLitrosVaca || 0}L · Búfala: ${f.totalLitrosBufala || 0}L)`
        : '') +
      lineasDet +
      `\n\n💵 Bruto: ${fmtUsd(f.totalBrutoUSD)}` +
      (Number(f.totalAdelantosUSD || 0) > 0 ? `\n➖ Adelantos: -${fmtUsd(f.totalAdelantosUSD)}` : '') +
      `\n✅ *NETO A PAGAR: ${fmtUsd(f.totalNetoUSD)}*\n` +
      `🇻🇪 *Total Bs:* ${fmtBs(f.totalNetoBs)} (Tasa: ${Number(f.tasaBCV || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })})\n` +
      (f.bancoNombre ? `🏦 ${f.bancoNombre}${f.numeroCuenta ? ` · ${f.numeroCuenta}` : ''}\n` : '') +
      `📌 Estado: *${f.pagado && !f.esPagadoParcial ? 'PAGADO' : f.esPagadoParcial ? 'PAGO PARCIAL' : 'PENDIENTE'}*` +
      (f.referenciaPago ? `\n🔖 Ref: ${f.referenciaPago}` : '');

    const rawPhone = String(f.pagoMovil || '').replace(/\D/g, '');
    const phone = rawPhone.length === 11 && rawPhone.startsWith('0') ? `58${rawPhone.slice(1)}` : rawPhone;
    const url = phone
      ? `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(texto)}`
      : `https://api.whatsapp.com/send?text=${encodeURIComponent(texto)}`;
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
        <div style={{ fontWeight: 900, fontSize: '15.5px', color: '#0f172a' }}>💳 Liquidaciones</div>
        <button
          type="button"
          onClick={() => cicloId > 0 && cargarPreliquidacion(cicloId)}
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
          <i className={`fa-solid fa-rotate ${cargandoLista ? 'fa-spin' : ''}`}></i>
        </button>
      </div>

      {/* Selector de Semana */}
      <div style={{ background: '#ffffff', borderRadius: '14px', padding: '10px 12px', border: '1px solid #e2e8f0' }}>
        <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#64748b', marginBottom: '5px', textTransform: 'uppercase' }}>
          Semana Operativa
        </div>
        <SearchableSelect
          options={ciclos.map((c) => ({
            value: c.id,
            label: `${c.codigo || `Semana #${c.numeroSemana || c.id}`} (${fmtFecha(c.fechaInicio)} - ${fmtFecha(c.fechaFin)})`,
            badge: String(c.estado || '').toUpperCase(),
          }))}
          value={cicloId}
          onChange={(v) => setCicloId(Number(v || 0))}
          placeholder="Buscar semana..."
        />
      </div>

      {/* Tarjeta Resumen Ejecutiva */}
      <div
        style={{
          background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
          borderRadius: '16px',
          padding: '14px 15px',
          color: '#ffffff',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
          <div>
            <div style={{ fontSize: '10px', fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase' }}>
              Neto Semana ({fincas.length} fincas)
            </div>
            <div style={{ fontSize: '21px', fontWeight: 900, color: '#34d399', marginTop: '2px' }}>
              {fmtUsd(resumen.totalNetoUSD)}
            </div>
            <div style={{ fontSize: '11.5px', color: '#cbd5e1', fontWeight: 700 }}>{fmtBs(resumen.totalNetoBs)}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '11px', fontWeight: 800, color: '#38bdf8' }}>{fmtLts(resumen.totalLitros)}</div>
            <div style={{ fontSize: '10.5px', color: '#94a3b8', marginTop: '2px' }}>
              Tasa: Bs. {resumen.tasaRef.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            {puedeEditar && resumen.pendientes > 0 && (
              <button
                type="button"
                onClick={() => {
                  setNuevaTasaInput(resumen.tasaRef ? String(resumen.tasaRef) : '');
                  setModalAccion('TASA');
                }}
                style={{
                  marginTop: '6px',
                  background: 'rgba(56,189,248,0.18)',
                  color: '#7dd3fc',
                  border: '1px solid rgba(56,189,248,0.4)',
                  borderRadius: '8px',
                  padding: '4px 8px',
                  fontSize: '10.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                💱 Actualizar Tasa
              </button>
            )}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          <div style={{ background: 'rgba(245,158,11,0.14)', borderRadius: '10px', padding: '7px 10px' }}>
            <div style={{ fontSize: '10px', color: '#fcd34d', fontWeight: 800 }}>⏳ PENDIENTES ({resumen.pendientes})</div>
            <div style={{ fontSize: '13.5px', fontWeight: 900, color: '#fef3c7' }}>{fmtUsd(resumen.pendienteUSD)}</div>
          </div>
          <div style={{ background: 'rgba(16,185,129,0.14)', borderRadius: '10px', padding: '7px 10px' }}>
            <div style={{ fontSize: '10px', color: '#6ee7b7', fontWeight: 800 }}>✅ PAGADAS</div>
            <div style={{ fontSize: '13.5px', fontWeight: 900, color: '#d1fae5' }}>
              {resumen.pagadas} / {fincas.length}
            </div>
          </div>
        </div>
      </div>

      {/* Filtros Estado + Buscador + Banco */}
      <div style={{ display: 'flex', gap: '6px' }}>
        {(['TODOS', 'PENDIENTES', 'PAGADAS'] as const).map((est) => {
          const active = filtroEstado === est;
          return (
            <button
              key={est}
              type="button"
              onClick={() => setFiltroEstado(est)}
              style={{
                flex: 1,
                padding: '8px 6px',
                borderRadius: '10px',
                border: active ? '1.5px solid #0f172a' : '1px solid #cbd5e1',
                background: active ? '#0f172a' : '#ffffff',
                color: active ? '#ffffff' : '#475569',
                fontWeight: 800,
                fontSize: '11.5px',
                cursor: 'pointer',
              }}
            >
              {est === 'TODOS'
                ? `Todas (${fincas.length})`
                : est === 'PENDIENTES'
                  ? `Pendientes (${resumen.pendientes})`
                  : `Pagadas (${resumen.pagadas})`}
            </button>
          );
        })}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: bancosDisponibles.length > 0 ? '1fr 130px' : '1fr', gap: '8px' }}>
        <input
          type="text"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar finca, propietario o banco..."
          style={{
            padding: '9px 12px',
            borderRadius: '11px',
            border: '1.5px solid #cbd5e1',
            fontSize: '13px',
            background: '#ffffff',
          }}
        />
        {bancosDisponibles.length > 0 && (
          <SearchableSelect
            options={[{ value: 'TODOS', label: 'Todos bancos' }, ...bancosDisponibles.map((b) => ({ value: b, label: b }))]}
            value={filtroBanco}
            onChange={(v) => setFiltroBanco(String(v || 'TODOS'))}
            placeholder="Banco"
          />
        )}
      </div>

      {/* Lista de Fincas */}
      {cargando || cargandoLista ? (
        <div style={{ textAlign: 'center', padding: '28px', color: '#64748b', fontWeight: 700 }}>
          Cargando liquidación...
        </div>
      ) : fincasFiltradas.length === 0 ? (
        <div
          style={{
            textAlign: 'center',
            padding: '28px 16px',
            background: '#ffffff',
            borderRadius: '14px',
            border: '1px solid #e2e8f0',
            color: '#64748b',
            fontWeight: 700,
          }}
        >
          No hay fincas en este filtro para la semana seleccionada.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {fincasFiltradas.map((f) => {
            const pagadoTotal = f.pagado && !f.esPagadoParcial;
            const badgeBg = pagadoTotal ? '#dcfce7' : f.esPagadoParcial ? '#dbeafe' : '#fef3c7';
            const badgeCol = pagadoTotal ? '#166534' : f.esPagadoParcial ? '#1d4ed8' : '#92400e';
            const badgeTxt = pagadoTotal ? '✅ Pagado' : f.esPagadoParcial ? '⚡ Parcial' : '⏳ Pendiente';

            return (
              <button
                key={f.fincaId}
                type="button"
                onClick={() => abrirDetalleFinca(f)}
                style={{
                  background: '#ffffff',
                  borderRadius: '14px',
                  padding: '12px 13px',
                  border: `1.5px solid ${pagadoTotal ? '#bbf7d0' : '#e2e8f0'}`,
                  textAlign: 'left',
                  cursor: 'pointer',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '10px',
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '13.5px', fontWeight: 900, color: '#0f172a' }}>{f.fincaNombre}</span>
                    <span style={{ fontSize: '10px', fontWeight: 800, padding: '2px 7px', borderRadius: '999px', background: badgeBg, color: badgeCol }}>
                      {badgeTxt}
                    </span>
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {f.propietarioNombre || 'Sin propietario'}
                    {f.bancoNombre ? ` · 🏦 ${f.bancoNombre}` : ''}
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748b', marginTop: '3px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <strong>{fmtLts(f.totalLitros)}</strong>
                    {tieneBufala && Number(f.totalLitrosBufala || 0) > 0 && (
                      <span style={{ color: '#7c3aed', fontWeight: 800 }}>🐃 {f.totalLitrosBufala}L</span>
                    )}
                    {Number(f.totalAdelantosUSD || 0) > 0 && (
                      <span style={{ color: '#b45309', fontWeight: 700 }}>Adel: -{fmtUsd(f.totalAdelantosUSD)}</span>
                    )}
                  </div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: pagadoTotal ? '#059669' : '#0f172a' }}>
                    {fmtUsd(f.totalNetoUSD)}
                  </div>
                  <div style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 700 }}>{fmtBs(f.totalNetoBs)}</div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Modal Detalle de Finca */}
      {fincaSel && !modalAccion && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.65)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
          }}
          onClick={() => setFincaSel(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              width: '100%',
              maxWidth: '540px',
              maxHeight: '88vh',
              overflowY: 'auto',
              borderTopLeftRadius: '22px',
              borderTopRightRadius: '22px',
              padding: '18px 16px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
              <div>
                <div style={{ fontSize: '17px', fontWeight: 900, color: '#0f172a' }}>{fincaSel.fincaNombre}</div>
                <div style={{ fontSize: '12px', color: '#475569', fontWeight: 600 }}>
                  👤 {fincaSel.propietarioNombre || 'Sin propietario'}
                  {fincaSel.cedulaRif ? ` · ${fincaSel.cedulaRif}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFincaSel(null)}
                style={{ background: '#f1f5f9', border: 'none', borderRadius: '10px', width: '32px', height: '32px', fontWeight: 900, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            {/* Datos Bancarios */}
            {(fincaSel.bancoNombre || fincaSel.numeroCuenta || fincaSel.pagoMovil) && (
              <div style={{ background: '#f8fafc', borderRadius: '12px', padding: '10px 12px', border: '1px solid #e2e8f0', fontSize: '12px' }}>
                <div style={{ fontWeight: 800, color: '#0f172a', marginBottom: '3px' }}>🏦 Datos Bancarios</div>
                {fincaSel.bancoNombre && <div>Banco: <strong>{fincaSel.bancoNombre}</strong></div>}
                {fincaSel.numeroCuenta && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '2px' }}>
                    <span>Cuenta: <strong>{fincaSel.numeroCuenta}</strong></span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(String(fincaSel.numeroCuenta || ''));
                        toast.success('Cuenta copiada');
                      }}
                      style={{ background: '#e0f2fe', color: '#0369a1', border: 'none', borderRadius: '6px', padding: '3px 8px', fontSize: '10.5px', fontWeight: 800, cursor: 'pointer' }}
                    >
                      Copiar
                    </button>
                  </div>
                )}
                {fincaSel.pagoMovil && <div style={{ marginTop: '2px' }}>Pago Móvil / Tel: <strong>{fincaSel.pagoMovil}</strong></div>}
              </div>
            )}

            {/* Resumen Económico */}
            <div style={{ background: '#f0fdf4', borderRadius: '12px', padding: '12px', border: '1.5px solid #bbf7d0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#334155' }}>
                <span>Total Litros ({fmtLts(fincaSel.totalLitros)})</span>
                <strong>{fmtUsd(fincaSel.totalBrutoUSD)}</strong>
              </div>
              {tieneBufala && Number(fincaSel.totalLitrosBufala || 0) > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: '#6d28d9', marginTop: '3px' }}>
                  <span>🐃 Búfala ({fincaSel.totalLitrosBufala}L · {fmtUsd(fincaSel.precioLitroBufalaUSD || 0)}/L)</span>
                  <strong>{fmtUsd(fincaSel.totalBufalaUSD || 0)}</strong>
                </div>
              )}
              {Number(fincaSel.totalLitrosVaca || 0) > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: '#1d4ed8', marginTop: '3px' }}>
                  <span>🥛 Vaca ({fincaSel.totalLitrosVaca}L · {fmtUsd(fincaSel.precioLitroUSD || 0)}/L)</span>
                  <strong>{fmtUsd(fincaSel.totalVacaUSD || 0)}</strong>
                </div>
              )}
              {Number(fincaSel.totalAdelantosUSD || 0) > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#b45309', marginTop: '4px' }}>
                  <span>➖ Adelantos / Deducciones</span>
                  <strong>-{fmtUsd(fincaSel.totalAdelantosUSD)}</strong>
                </div>
              )}
              <div style={{ borderTop: '1px dashed #86efac', marginTop: '8px', paddingTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <span style={{ fontSize: '13px', fontWeight: 900, color: '#065f46' }}>NETO A PAGAR</span>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '17px', fontWeight: 900, color: '#047857' }}>{fmtUsd(fincaSel.totalNetoUSD)}</div>
                  <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#065f46' }}>{fmtBs(fincaSel.totalNetoBs)}</div>
                </div>
              </div>
            </div>

            {/* Detalle Diario */}
            <div>
              <div style={{ fontSize: '11.5px', fontWeight: 900, color: '#475569', marginBottom: '6px', textTransform: 'uppercase' }}>
                📅 Detalle Diario ({detalleDiario.length} días)
              </div>
              {cargandoDetalle ? (
                <div style={{ fontSize: '12px', color: '#64748b', padding: '10px', textAlign: 'center' }}>Cargando días...</div>
              ) : detalleDiario.length === 0 ? (
                <div style={{ fontSize: '12px', color: '#64748b', padding: '10px', textAlign: 'center', background: '#f8fafc', borderRadius: '10px' }}>
                  Sin desglose diario registrado.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  {detalleDiario.map((d, idx) => (
                    <div
                      key={`${d.fecha}-${idx}`}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '8px 10px',
                        borderRadius: '10px',
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        fontSize: '12px',
                      }}
                    >
                      <div>
                        <strong style={{ color: '#0f172a' }}>{fmtFecha(d.fecha)}</strong>
                        <div style={{ fontSize: '11px', color: '#64748b' }}>
                          {[
                            d.litrosVaca > 0 ? `🥛 ${d.litrosVaca}L` : '',
                            tieneBufala && d.litrosBufala > 0 ? `🐃 ${d.litrosBufala}L` : '',
                            d.litrosAcida > 0 ? `⚠️ Ácida ${d.litrosAcida}L` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                      <strong style={{ color: '#0f172a' }}>{fmtUsd(d.totalDiaUSD)}</strong>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Botones Acción */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
              {puedeEditar && (!fincaSel.pagado || fincaSel.esPagadoParcial) && (
                <button
                  type="button"
                  onClick={() => abrirModalPagar(fincaSel)}
                  style={{
                    width: '100%',
                    padding: '13px',
                    borderRadius: '12px',
                    border: 'none',
                    background: 'linear-gradient(135deg, #059669, #047857)',
                    color: '#ffffff',
                    fontWeight: 900,
                    fontSize: '14px',
                    cursor: 'pointer',
                  }}
                >
                  ✅ Registrar Pago ({fmtUsd(fincaSel.totalNetoUSD)})
                </button>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: puedeEditar && (fincaSel.pagado || fincaSel.esPagadoParcial) ? '1fr 1fr' : '1fr', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => compartirWhatsApp(fincaSel)}
                  style={{
                    padding: '11px',
                    borderRadius: '12px',
                    border: 'none',
                    background: '#16a34a',
                    color: '#ffffff',
                    fontWeight: 800,
                    fontSize: '13px',
                    cursor: 'pointer',
                  }}
                >
                  📲 WhatsApp
                </button>
                {puedeEditar && (fincaSel.pagado || fincaSel.esPagadoParcial) && (
                  <button
                    type="button"
                    onClick={() => abrirModalRevertir(fincaSel)}
                    style={{
                      padding: '11px',
                      borderRadius: '12px',
                      border: '1.5px solid #fecaca',
                      background: '#fef2f2',
                      color: '#dc2626',
                      fontWeight: 800,
                      fontSize: '13px',
                      cursor: 'pointer',
                    }}
                  >
                    ↩️ Revertir Pago
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Pagar / Revertir / Actualizar Tasa */}
      {modalAccion && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.7)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
          onClick={() => !procesando && setModalAccion(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              width: '100%',
              maxWidth: '400px',
              borderRadius: '18px',
              padding: '18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            {modalAccion === 'TASA' ? (
              <>
                <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a' }}>💱 Actualizar Tasa BCV (Pendientes)</div>
                <div style={{ fontSize: '12px', color: '#475569' }}>
                  Se recalculará el monto en Bolívares para las <strong>{resumen.pendientes} finca(s)</strong> pendientes de esta semana.
                </div>
                <input
                  type="number"
                  step="0.0001"
                  value={nuevaTasaInput}
                  onChange={(e) => setNuevaTasaInput(e.target.value)}
                  placeholder="Ej: 947.4028"
                  style={{ padding: '11px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 800, fontSize: '15px' }}
                />
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" onClick={() => setModalAccion(null)} style={{ flex: 1, padding: '11px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff', fontWeight: 800 }}>
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={procesando}
                    onClick={ejecutarActualizarTasa}
                    style={{ flex: 1, padding: '11px', borderRadius: '10px', border: 'none', background: '#0284c7', color: '#fff', fontWeight: 900 }}
                  >
                    {procesando ? 'Aplicando...' : 'Aplicar Tasa'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div style={{ fontSize: '16px', fontWeight: 900, color: modalAccion === 'PAGAR' ? '#065f46' : '#b91c1c' }}>
                  {modalAccion === 'PAGAR' ? '✅ Confirmar Pago de Finca' : '↩️ Revertir Pago de Finca'}
                </div>
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>{fincaSel?.fincaNombre}</div>

                {fincaSel && tieneVacaYBufala(fincaSel) && (
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {(['AMBOS', 'VACA', 'BUFALA'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTipoLecheAccion(t)}
                        style={{
                          flex: 1,
                          padding: '8px 6px',
                          borderRadius: '9px',
                          border: tipoLecheAccion === t ? '2px solid #059669' : '1px solid #cbd5e1',
                          background: tipoLecheAccion === t ? '#ecfdf5' : '#fff',
                          fontWeight: 800,
                          fontSize: '11.5px',
                        }}
                      >
                        {t === 'AMBOS' ? 'Ambas' : t === 'VACA' ? '🥛 Vaca' : '🐃 Búfala'}
                      </button>
                    ))}
                  </div>
                )}

                <div>
                  <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#475569' }}>
                    {modalAccion === 'PAGAR' ? 'Referencia / Observación de Pago' : 'Motivo de Reversión'}
                  </label>
                  <input
                    type="text"
                    value={referenciaInput}
                    onChange={(e) => setReferenciaInput(e.target.value)}
                    placeholder={modalAccion === 'PAGAR' ? 'Ej: Pago Móvil #452189' : 'Ej: Ajuste de litros o tasa'}
                    style={{ width: '100%', marginTop: '4px', padding: '10px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '13px' }}
                  />
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" onClick={() => setModalAccion(null)} style={{ flex: 1, padding: '11px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff', fontWeight: 800 }}>
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={procesando}
                    onClick={modalAccion === 'PAGAR' ? ejecutarPago : ejecutarReversion}
                    style={{
                      flex: 1,
                      padding: '11px',
                      borderRadius: '10px',
                      border: 'none',
                      background: modalAccion === 'PAGAR' ? '#059669' : '#dc2626',
                      color: '#fff',
                      fontWeight: 900,
                    }}
                  >
                    {procesando ? 'Procesando...' : modalAccion === 'PAGAR' ? 'Confirmar Pago' : 'Revertir Pago'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
