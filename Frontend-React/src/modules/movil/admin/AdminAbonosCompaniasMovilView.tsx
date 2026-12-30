import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import apiClient from '@/api/client';
import { finanzasApi } from '@/api/finanzas.api';
import { catalogosApi } from '@/api/catalogos.api';
import { bcvApi } from '@/api/bcv.api';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import { calcularImputacionAbonosSemana } from '@/utils/imputacionAbonos';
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

export const AdminAbonosCompaniasMovilView: React.FC<Props> = ({
  onBack,
  puedeCrear,
  puedeEliminar,
  tasaBcvHoy,
}) => {
  const [resumen, setResumen] = useState<any[]>([]);
  const [semanasComp, setSemanasComp] = useState<any[]>([]);
  const [bancos, setBancos] = useState<any[]>([]);
  const [bcvHist, setBcvHist] = useState<any[]>([]);
  const [cargando, setCargando] = useState(true);
  const [busqueda, setBusqueda] = useState('');
  const [soloConSaldo, setSoloConSaldo] = useState(true);

  // Detalle de Compañía -> Semana
  const [compSeleccionada, setCompSeleccionada] = useState<any | null>(null);
  const [tabCompania, setTabCompania] = useState<'SEMANAS' | 'HISTORIAL'>('SEMANAS');
  const [abonosCompania, setAbonosCompania] = useState<any[]>([]);
  const [semanaDetalle, setSemanaDetalle] = useState<any | null>(null);
  const [despachosSemana, setDespachosSemana] = useState<any[]>([]);
  const [abonosSemana, setAbonosSemana] = useState<any[]>([]);
  const [cargandoDetalle, setCargandoDetalle] = useState(false);

  // Modal Registrar Abono
  const [modalAbono, setModalAbono] = useState(false);
  const [abFecha, setAbFecha] = useState(getHoyLocalYMD());
  const [abTasa, setAbTasa] = useState(tasaBcvHoy > 0 ? String(tasaBcvHoy) : '');
  const [abUsd, setAbUsd] = useState('');
  const [abBs, setAbBs] = useState('');
  const [abBancoId, setAbBancoId] = useState<number>(0);
  const [abViajeId, setAbViajeId] = useState<number>(0);
  const [abRef, setAbRef] = useState('');
  const [abObs, setAbObs] = useState('');
  const [guardandoAbono, setGuardandoAbono] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const [resC, semC, bList, histBcv] = await Promise.all([
        finanzasApi.getResumenCobranzasCompanias(),
        apiClient.get('/catalogos/companias/resumen-cobranzas-semanas').then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
        catalogosApi.getBancos().catch(() => []),
        bcvApi.getHistorial(120).catch(() => []),
      ]);
      setResumen(Array.isArray(resC) ? resC : []);
      setSemanasComp(semC);
      setBancos(bList);
      setBcvHist(histBcv);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al cargar cobranzas');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const buscarTasaPorFecha = useCallback(
    (fechaYmd: string): number => {
      const target = String(fechaYmd || '').split('T')[0];
      if (!target || bcvHist.length === 0) return tasaBcvHoy;
      const asc = [...bcvHist]
        .map((h) => ({ f: String(h.fecha || '').split('T')[0], t: Number(h.tasaDolarBs ?? h.tasa ?? 0) }))
        .filter((x) => x.f && x.t > 0)
        .sort((a, b) => a.f.localeCompare(b.f));
      const matchUp = asc.find((x) => x.f >= target);
      if (matchUp) return matchUp.t;
      return asc[asc.length - 1]?.t || tasaBcvHoy;
    },
    [bcvHist, tasaBcvHoy]
  );

  const abrirDetalleSemana = async (comp: any, sem: any) => {
    setSemanaDetalle(sem);
    setCargandoDetalle(true);
    try {
      const compId = Number(comp.companiaId ?? comp.id);
      const cicloId = Number(sem.cicloId ?? sem.CicloId ?? 0);
      const [desps, abs] = await Promise.all([
        cicloId > 0
          ? apiClient
              .get(`/catalogos/companias/${compId}/semanas/${cicloId}/despachos`)
              .then((r) => (Array.isArray(r.data) ? r.data : []))
              .catch(() => [])
          : Promise.resolve([]),
        finanzasApi.getAbonosCompanias(compId).catch(() => []),
      ]);
      setDespachosSemana(desps);
      const absFiltrados = cicloId > 0
        ? abs.filter((a: any) => Number(a.cicloId ?? a.CicloId ?? 0) === cicloId)
        : abs.filter((a: any) => Number(a.deudaViejaId ?? a.DeudaViejaId ?? 0) === Number(sem.deudaViejaId ?? sem.DeudaViejaId ?? -1));
      setAbonosSemana(absFiltrados);
    } finally {
      setCargandoDetalle(false);
    }
  };

  const imputacion = useMemo(() => {
    if (!semanaDetalle || despachosSemana.length === 0) return null;
    const saldoReal = Number(semanaDetalle.saldoPendienteUSD ?? semanaDetalle.SaldoPendienteUSD ?? 0);
    return calcularImputacionAbonosSemana(
      despachosSemana.map((d: any) => ({
        id: Number(d.id ?? d.Id),
        fecha: d.fecha ?? d.Fecha,
        montoUSD: Number(d.montoUSD ?? d.MontoUSD ?? Number(d.litros ?? d.Litros ?? 0) * Number(d.precioLitroUSD ?? d.PrecioLitroUSD ?? 0)),
      })),
      abonosSemana,
      saldoReal
    );
  }, [semanaDetalle, despachosSemana, abonosSemana]);

  const kpis = useMemo(() => {
    const abiertas = resumen.filter((r) => Number(r.saldoPendienteUSD ?? r.SaldoPendienteUSD ?? 0) > 0.01);
    return {
      facturado: abiertas.reduce((s, r) => s + Number(r.totalFacturadoUSD ?? r.TotalFacturadoUSD ?? 0), 0),
      abonado: abiertas.reduce((s, r) => s + Number(r.totalAbonadoUSD ?? r.TotalAbonadoUSD ?? 0), 0),
      saldo: abiertas.reduce((s, r) => s + Number(r.saldoPendienteUSD ?? r.SaldoPendienteUSD ?? 0), 0),
      compConSaldo: abiertas.length,
    };
  }, [resumen]);

  const companiasFiltradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return resumen.filter((r) => {
      const saldo = Number(r.saldoPendienteUSD ?? r.SaldoPendienteUSD ?? 0);
      if (soloConSaldo && saldo <= 0.01) return false;
      const nom = String(r.companiaNombre ?? r.CompaniaNombre ?? r.nombre ?? '').toLowerCase();
      return !q || nom.includes(q);
    });
  }, [resumen, soloConSaldo, busqueda]);

  const semanasDeCompania = useMemo(() => {
    if (!compSeleccionada) return [];
    const cId = Number(compSeleccionada.companiaId ?? compSeleccionada.id);
    return semanasComp.filter((s) => Number(s.companiaId ?? s.CompaniaId) === cId);
  }, [compSeleccionada, semanasComp]);

  const abrirModalRegistrarAbono = (montoDefaultUsd: number, viajeIdDefault = 0) => {
    const hoy = getHoyLocalYMD();
    const rate = buscarTasaPorFecha(hoy) || tasaBcvHoy;
    setAbFecha(hoy);
    setAbTasa(rate > 0 ? String(rate) : '');
    setAbUsd(montoDefaultUsd > 0 ? montoDefaultUsd.toFixed(2) : '');
    setAbBs(montoDefaultUsd > 0 && rate > 0 ? (montoDefaultUsd * rate).toFixed(2) : '');
    setAbBancoId(0);
    setAbViajeId(viajeIdDefault);
    setAbRef('');
    setAbObs('');
    setModalAbono(true);
  };

  const handleGuardarAbono = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!compSeleccionada || !semanaDetalle) return;
    const mUsd = Number(String(abUsd).replace(',', '.'));
    if (!mUsd || mUsd <= 0) {
      toast.error('Ingresa un monto USD válido');
      return;
    }
    const rate = Number(String(abTasa).replace(',', '.')) || tasaBcvHoy;
    const compId = Number(compSeleccionada.companiaId ?? compSeleccionada.id);
    const cicloId = Number(semanaDetalle.cicloId ?? semanaDetalle.CicloId ?? 0);
    const deudaViejaId = Number(semanaDetalle.deudaViejaId ?? semanaDetalle.DeudaViejaId ?? 0);
    setGuardandoAbono(true);
    try {
      await finanzasApi.crearAbonoCompania({
        companiaId: compId,
        cicloId: cicloId > 0 ? cicloId : undefined,
        deudaViejaId: deudaViejaId > 0 ? deudaViejaId : undefined,
        fecha: abFecha,
        montoUSD: mUsd,
        montoBs: rate > 0 ? Number((mUsd * rate).toFixed(2)) : undefined,
        tasaBcv: rate > 0 ? rate : undefined,
        bancoId: abBancoId > 0 ? abBancoId : undefined,
        controlCompaniaId: abViajeId > 0 ? abViajeId : undefined,
        referenciaBancaria: abRef.trim() || undefined,
        observaciones: abObs.trim() || (abViajeId > 0 ? `[VIAJE:#${abViajeId}]` : 'Abono desde App Móvil'),
        tipoPago: 'TRANSFERENCIA',
      } as any);
      toast.success(`Abono de ${fmtUsd(mUsd)} registrado`);
      setModalAbono(false);
      await cargar();
      await abrirDetalleSemana(compSeleccionada, semanaDetalle);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al registrar abono');
    } finally {
      setGuardandoAbono(false);
    }
  };

  const handleEliminarAbono = async (abId: number) => {
    if (!window.confirm('¿Eliminar este abono?')) return;
    try {
      await apiClient.delete(`/catalogos/companias/abonos/${abId}`);
      toast.success('Abono eliminado');
      await cargar();
      if (compSeleccionada && semanaDetalle) await abrirDetalleSemana(compSeleccionada, semanaDetalle);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudo eliminar el abono');
    }
  };

  const compartirEstadoWa = (comp: any, sem?: any) => {
    const nom = comp.companiaNombre ?? comp.CompaniaNombre ?? comp.nombre;
    if (sem) {
      const fact = Number(sem.totalFacturadoUSD ?? sem.TotalFacturadoUSD ?? 0);
      const ab = Number(sem.totalAbonadoUSD ?? sem.TotalAbonadoUSD ?? 0);
      const sal = Number(sem.saldoPendienteUSD ?? sem.SaldoPendienteUSD ?? 0);
      const txt = `🧾 *Estado de Cuenta — ${nom}*\nPeríodo: *${sem.SemanaCodigo || sem.semanaCodigo || sem.cicloCodigo || sem.CicloCodigo || 'Deuda Vieja'}*\nFacturado: ${fmtUsd(fact)}\nAbonado: ${fmtUsd(ab)}\nSaldo Pendiente: *${fmtUsd(sal)}*${tasaBcvHoy > 0 ? ` (${fmtBs(sal * tasaBcvHoy)})` : ''}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank');
      return;
    }
    const sal = Number(comp.saldoPendienteUSD ?? comp.SaldoPendienteUSD ?? 0);
    const txt = `🧾 *Estado de Cuenta — ${nom}*\nSaldo Pendiente Total: *${fmtUsd(sal)}*${tasaBcvHoy > 0 ? ` (${fmtBs(sal * tasaBcvHoy)})` : ''}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank');
  };

  // NIVEL 3: Detalle de Semana + Envíos + Imputación Inteligente
  if (compSeleccionada && semanaDetalle) {
    const nomComp = compSeleccionada.companiaNombre ?? compSeleccionada.CompaniaNombre ?? compSeleccionada.nombre;
    const fact = Number(semanaDetalle.totalFacturadoUSD ?? semanaDetalle.TotalFacturadoUSD ?? 0);
    const ab = Number(semanaDetalle.totalAbonadoUSD ?? semanaDetalle.TotalAbonadoUSD ?? 0);
    const sal = Math.max(0, Number(semanaDetalle.saldoPendienteUSD ?? semanaDetalle.SaldoPendienteUSD ?? 0));

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
          <button
            type="button"
            onClick={() => setSemanaDetalle(null)}
            style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '7px 12px', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
          >
            ← Semanas
          </button>
          <div style={{ fontSize: '13.5px', fontWeight: 900, color: '#0f172a', textAlign: 'center' }}>
            {nomComp}
          </div>
          <button
            type="button"
            onClick={() => compartirEstadoWa(compSeleccionada, semanaDetalle)}
            style={{ background: '#dcfce7', color: '#15803d', border: 'none', borderRadius: '10px', padding: '7px 10px', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
          >
            <i className="fa-brands fa-whatsapp"></i>
          </button>
        </div>

        <div style={{ background: '#0f172a', color: '#fff', borderRadius: '16px', padding: '14px' }}>
          <div style={{ fontSize: '11px', fontWeight: 800, color: '#94a3b8' }}>
            {semanaDetalle.SemanaCodigo || semanaDetalle.semanaCodigo || semanaDetalle.cicloCodigo || semanaDetalle.CicloCodigo || 'Deuda Histórica'}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', marginTop: '8px' }}>
            <div>
              <div style={{ fontSize: '9.5px', color: '#94a3b8', fontWeight: 800 }}>FACTURADO</div>
              <div style={{ fontSize: '14px', fontWeight: 900 }}>{fmtUsd(fact)}</div>
            </div>
            <div>
              <div style={{ fontSize: '9.5px', color: '#94a3b8', fontWeight: 800 }}>ABONADO</div>
              <div style={{ fontSize: '14px', fontWeight: 900, color: '#34d399' }}>{fmtUsd(ab)}</div>
            </div>
            <div>
              <div style={{ fontSize: '9.5px', color: '#94a3b8', fontWeight: 800 }}>PENDIENTE</div>
              <div style={{ fontSize: '14px', fontWeight: 900, color: sal > 0.01 ? '#fbbf24' : '#34d399' }}>{fmtUsd(sal)}</div>
            </div>
          </div>
          {puedeCrear && sal > 0.01 && (
            <button
              type="button"
              onClick={() => abrirModalRegistrarAbono(sal, 0)}
              style={{ marginTop: '10px', width: '100%', padding: '9px', borderRadius: '10px', border: 'none', background: '#10b981', color: '#fff', fontSize: '12.5px', fontWeight: 900, cursor: 'pointer' }}
            >
              + Registrar Abono ({fmtUsd(sal)})
            </button>
          )}
        </div>

        {cargandoDetalle ? (
          <div style={{ textAlign: 'center', padding: '20px', color: '#64748b', fontWeight: 700 }}>Cargando envíos y abonos...</div>
        ) : (
          <>
            {despachosSemana.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ fontSize: '12px', fontWeight: 900, color: '#334155' }}>
                  🚚 Envíos de la Semana ({despachosSemana.length})
                  {imputacion && imputacion.metodoImputacion !== 'NINGUNO' && (
                    <span style={{ marginLeft: '6px', fontSize: '10px', background: '#e0f2fe', color: '#0369a1', padding: '2px 7px', borderRadius: '999px' }}>
                      {imputacion.metodoImputacion === 'EXACTO' ? 'Coincidencia Exacta' : imputacion.metodoImputacion}
                    </span>
                  )}
                </div>
                {despachosSemana.map((d: any) => {
                  const idV = Number(d.id ?? d.Id);
                  const imp = imputacion?.porViaje[idV];
                  const montoV = imp?.montoUSD ?? Number(d.montoUSD ?? d.MontoUSD ?? 0);
                  const restaV = imp?.saldoRestanteUSD ?? montoV;
                  const estado = imp?.estado || 'PENDIENTE';
                  const badgeStyle =
                    estado === 'PAGADO'
                      ? { bg: '#dcfce7', color: '#166534', text: '✓ Pagado' }
                      : estado === 'CUBIERTO_GENERAL'
                      ? { bg: '#e0f2fe', color: '#0369a1', text: '✓ Cubierto (Gral.)' }
                      : estado === 'PARCIAL'
                      ? { bg: '#fef3c7', color: '#92400e', text: `Parcial · Resta ${fmtUsd(restaV)}` }
                      : { bg: '#fee2e2', color: '#991b1b', text: 'Pendiente' };
                  return (
                    <div key={idV} style={{ background: '#fff', borderRadius: '12px', padding: '10px 12px', border: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div>
                        <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#0f172a' }}>
                          {String(d.fecha ?? d.Fecha ?? '').split('T')[0]} • {Number(d.LitrosRecibidos ?? d.litrosRecibidos ?? d.LitrosDespachados ?? d.litrosDespachados ?? d.litros ?? d.Litros ?? 0).toLocaleString('es-VE')} L
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748b' }}>
                          {d.tipoLeche || d.TipoLeche || 'VACA'} • {fmtUsd(montoV)}
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                        <span style={{ fontSize: '10px', fontWeight: 900, padding: '3px 8px', borderRadius: '999px', background: badgeStyle.bg, color: badgeStyle.color }}>
                          {badgeStyle.text}
                        </span>
                        {puedeCrear && restaV > 0.01 && (
                          <button
                            type="button"
                            onClick={() => abrirModalRegistrarAbono(restaV, idV)}
                            style={{ background: '#ecfdf5', color: '#047857', border: '1px solid #6ee7b7', borderRadius: '7px', padding: '3px 8px', fontSize: '10.5px', fontWeight: 800, cursor: 'pointer' }}
                          >
                            Cancelar {fmtUsd(restaV)}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ fontSize: '12px', fontWeight: 900, color: '#334155' }}>
                💵 Historial de Abonos ({abonosSemana.length})
              </div>
              {abonosSemana.length === 0 ? (
                <div style={{ fontSize: '12px', color: '#64748b', background: '#f8fafc', padding: '12px', borderRadius: '10px', textAlign: 'center' }}>
                  Aún no hay abonos registrados en este período.
                </div>
              ) : (
                abonosSemana.map((abItem: any) => (
                  <div key={abItem.id ?? abItem.Id} style={{ background: '#fff', borderRadius: '12px', padding: '10px 12px', border: '1px solid #bbf7d0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <div>
                      <div style={{ fontSize: '13.5px', fontWeight: 900, color: '#047857' }}>
                        +{fmtUsd(Number(abItem.montoUSD ?? abItem.MontoUSD ?? 0))}
                      </div>
                      <div style={{ fontSize: '11px', color: '#64748b' }}>
                        📅 {String(abItem.fecha ?? abItem.Fecha ?? '').split('T')[0]} {(abItem.ReferenciaBancaria || abItem.referenciaBancaria) ? `• Ref: ${abItem.ReferenciaBancaria || abItem.referenciaBancaria}` : ''}
                      </div>
                    </div>
                    {puedeEliminar && (
                      <button
                        type="button"
                        onClick={() => handleEliminarAbono(Number(abItem.id ?? abItem.Id))}
                        style={{ background: '#fef2f2', color: '#dc2626', border: 'none', borderRadius: '8px', padding: '6px 9px', fontSize: '11.5px', cursor: 'pointer' }}
                      >
                        🗑️
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {/* Modal Registrar Abono */}
        {modalAbono && (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.65)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '14px' }}>
            <form onSubmit={handleGuardarAbono} style={{ width: '100%', maxWidth: '430px', maxHeight: '90vh', overflowY: 'auto', background: '#fff', borderRadius: '18px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a' }}>Registrar Abono — {nomComp}</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 800 }}>Fecha Abono</label>
                  <input
                    type="date"
                    value={abFecha}
                    onChange={(e) => {
                      const f = e.target.value;
                      setAbFecha(f);
                      const r = buscarTasaPorFecha(f);
                      if (r > 0) {
                        setAbTasa(String(r));
                        const u = Number(String(abUsd).replace(',', '.'));
                        if (u > 0) setAbBs((u * r).toFixed(2));
                      }
                    }}
                    style={{ width: '100%', marginTop: '3px', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 800 }}>Tasa BCV</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={abTasa}
                    onChange={(e) => {
                      setAbTasa(e.target.value);
                      const r = Number(e.target.value);
                      const u = Number(String(abUsd).replace(',', '.'));
                      if (r > 0 && u > 0) setAbBs((u * r).toFixed(2));
                    }}
                    style={{ width: '100%', marginTop: '3px', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 800 }}
                  />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 800 }}>Monto USD ($) *</label>
                  <input
                    type="number"
                    step="0.01"
                    value={abUsd}
                    onChange={(e) => {
                      setAbUsd(e.target.value);
                      const u = Number(e.target.value);
                      const r = Number(abTasa) || tasaBcvHoy;
                      if (r > 0 && u > 0) setAbBs((u * r).toFixed(2));
                    }}
                    required
                    style={{ width: '100%', marginTop: '3px', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 900 }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 800 }}>Monto Bs.</label>
                  <input
                    type="number"
                    step="0.01"
                    value={abBs}
                    onChange={(e) => {
                      setAbBs(e.target.value);
                      const bs = Number(e.target.value);
                      const r = Number(abTasa) || tasaBcvHoy;
                      if (r > 0 && bs > 0) setAbUsd((bs / r).toFixed(2));
                    }}
                    style={{ width: '100%', marginTop: '3px', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontWeight: 800, color: '#0369a1' }}
                  />
                </div>
              </div>
              {despachosSemana.length > 0 && (
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 800, display: 'block', marginBottom: '4px' }}>Aplicar a Envío (Opcional)</label>
                  <SearchableSelect
                    options={[
                      { value: 0, label: 'Abono general a la semana' },
                      ...despachosSemana.map((d: any) => ({
                        value: Number(d.id ?? d.Id),
                        label: `${String(d.fecha ?? d.Fecha ?? '').split('T')[0]} • ${Number(d.LitrosRecibidos ?? d.litrosRecibidos ?? d.LitrosDespachados ?? d.litrosDespachados ?? d.litros ?? d.Litros ?? 0)} L (${fmtUsd(Number(d.montoUSD ?? d.MontoUSD ?? 0))})`,
                      })),
                    ]}
                    value={abViajeId}
                    onChange={(v) => setAbViajeId(Number(v || 0))}
                    placeholder="Abono general..."
                  />
                </div>
              )}
              <div>
                <label style={{ fontSize: '11px', fontWeight: 800, display: 'block', marginBottom: '4px' }}>Banco</label>
                <SearchableSelect
                  options={[
                    { value: 0, label: 'Sin banco específico' },
                    ...bancos.map((b) => ({ value: b.id, label: b.nombre })),
                  ]}
                  value={abBancoId}
                  onChange={(v) => setAbBancoId(Number(v || 0))}
                  placeholder="Buscar banco..."
                />
              </div>
              <input type="text" value={abRef} onChange={(e) => setAbRef(e.target.value)} placeholder="Referencia bancaria..." style={{ width: '100%', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }} />
              <input type="text" value={abObs} onChange={(e) => setAbObs(e.target.value)} placeholder="Observaciones..." style={{ width: '100%', padding: '9px', borderRadius: '10px', border: '1.5px solid #cbd5e1' }} />
              <div style={{ display: 'flex', gap: '8px' }}>
                <button type="button" onClick={() => setModalAbono(false)} style={{ flex: 1, padding: '10px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 800, cursor: 'pointer' }}>Cancelar</button>
                <button type="submit" disabled={guardandoAbono} style={{ flex: 1, padding: '10px', borderRadius: '10px', border: 'none', background: '#059669', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
                  {guardandoAbono ? 'Guardando...' : 'Guardar Abono'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  // NIVEL 2: Semanas / Deudas de una Compañía
  if (compSeleccionada) {
    const nomComp = compSeleccionada.companiaNombre ?? compSeleccionada.CompaniaNombre ?? compSeleccionada.nombre;
    const salComp = Math.max(0, Number(compSeleccionada.saldoPendienteUSD ?? compSeleccionada.SaldoPendienteUSD ?? 0));
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
          <button
            type="button"
            onClick={() => setCompSeleccionada(null)}
            style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '7px 12px', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
          >
            ← Compañías
          </button>
          <div style={{ fontSize: '14px', fontWeight: 900, color: '#0f172a' }}>{nomComp}</div>
          <button
            type="button"
            onClick={() => compartirEstadoWa(compSeleccionada)}
            style={{ background: '#dcfce7', color: '#15803d', border: 'none', borderRadius: '10px', padding: '7px 10px', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
          >
            <i className="fa-brands fa-whatsapp"></i>
          </button>
        </div>

        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '13px', padding: '11px 13px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', fontWeight: 800, color: '#991b1b' }}>Saldo Pendiente Total</span>
          <span style={{ fontSize: '18px', fontWeight: 900, color: '#dc2626' }}>{fmtUsd(salComp)}</span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', background: '#e2e8f0', padding: '4px', borderRadius: '12px' }}>
          <button
            type="button"
            onClick={() => setTabCompania('SEMANAS')}
            style={{ padding: '8px', borderRadius: '9px', border: 'none', background: tabCompania === 'SEMANAS' ? '#0f172a' : 'transparent', color: tabCompania === 'SEMANAS' ? '#fff' : '#475569', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
          >
            📅 Semanas ({semanasDeCompania.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTabCompania('HISTORIAL');
              const cId = Number(compSeleccionada.companiaId ?? compSeleccionada.id);
              finanzasApi.getAbonosCompanias(cId).then((list) => setAbonosCompania(Array.isArray(list) ? list : [])).catch(() => {});
            }}
            style={{ padding: '8px', borderRadius: '9px', border: 'none', background: tabCompania === 'HISTORIAL' ? '#0f172a' : 'transparent', color: tabCompania === 'HISTORIAL' ? '#fff' : '#475569', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
          >
            📜 Historial Abonos
          </button>
        </div>

        {tabCompania === 'HISTORIAL' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {abonosCompania.length === 0 ? (
              <div style={{ fontSize: '12px', color: '#64748b', background: '#f8fafc', padding: '16px', borderRadius: '12px', textAlign: 'center' }}>
                Esta compañía aún no tiene abonos registrados.
              </div>
            ) : (
              abonosCompania.map((abItem: any) => (
                <div key={abItem.Id ?? abItem.id} style={{ background: '#fff', borderRadius: '13px', padding: '11px 13px', border: '1px solid #bbf7d0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 900, color: '#047857' }}>
                      +{fmtUsd(Number(abItem.MontoUSD ?? abItem.montoUSD ?? 0))}
                    </div>
                    <div style={{ fontSize: '11px', color: '#334155', fontWeight: 700 }}>
                      {abItem.SemanaCodigo || abItem.semanaCodigo || 'Abono general'}
                    </div>
                    <div style={{ fontSize: '11px', color: '#64748b' }}>
                      📅 {String(abItem.Fecha ?? abItem.fecha ?? '').split('T')[0]} {(abItem.BancoNombre || abItem.bancoNombre) ? `• 🏦 ${abItem.BancoNombre || abItem.bancoNombre}` : ''} {(abItem.ReferenciaBancaria || abItem.referenciaBancaria) ? `• Ref: ${abItem.ReferenciaBancaria || abItem.referenciaBancaria}` : ''}
                    </div>
                  </div>
                  {puedeEliminar && (
                    <button
                      type="button"
                      onClick={() => handleEliminarAbono(Number(abItem.Id ?? abItem.id))}
                      style={{ background: '#fef2f2', color: '#dc2626', border: 'none', borderRadius: '8px', padding: '6px 9px', fontSize: '11.5px', cursor: 'pointer' }}
                    >
                      🗑️
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {semanasDeCompania.map((s, idx) => {
            const fact = Number(s.totalFacturadoUSD ?? s.TotalFacturadoUSD ?? 0);
            const ab = Number(s.totalAbonadoUSD ?? s.TotalAbonadoUSD ?? 0);
            const sal = Math.max(0, Number(s.saldoPendienteUSD ?? s.SaldoPendienteUSD ?? 0));
            const pct = fact > 0 ? Math.min(100, Math.round((ab / fact) * 100)) : 100;
            return (
              <div
                key={`${s.cicloId || s.deudaViejaId || idx}`}
                onClick={() => abrirDetalleSemana(compSeleccionada, s)}
                style={{
                  background: '#fff',
                  borderRadius: '14px',
                  padding: '12px 14px',
                  border: sal > 0.01 ? '1.5px solid #fca5a5' : '1px solid #bbf7d0',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: '13.5px', fontWeight: 900, color: '#0f172a' }}>
                    {s.SemanaCodigo || s.semanaCodigo || s.cicloCodigo || s.CicloCodigo || 'Deuda Vieja'}
                  </div>
                  <div style={{ fontSize: '14px', fontWeight: 900, color: sal > 0.01 ? '#dc2626' : '#059669' }}>
                    {sal > 0.01 ? `Resta ${fmtUsd(sal)}` : '✓ Pagada'}
                  </div>
                </div>
                <div style={{ fontSize: '11px', color: '#64748b' }}>
                  Facturado: {fmtUsd(fact)} • Abonado: {fmtUsd(ab)} ({pct}%)
                </div>
                <div style={{ width: '100%', height: '5px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: sal <= 0.01 ? '#10b981' : '#0ea5e9' }} />
                </div>
              </div>
            );
          })}
        </div>
        )}
      </div>
    );
  }

  // NIVEL 1: Lista de Compañías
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
        <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a' }}>Abonos a Compañías</div>
        <button
          type="button"
          onClick={() => setSoloConSaldo((s) => !s)}
          style={{ background: soloConSaldo ? '#fee2e2' : '#f1f5f9', color: soloConSaldo ? '#991b1b' : '#334155', border: 'none', borderRadius: '9px', padding: '6px 9px', fontSize: '11px', fontWeight: 800, cursor: 'pointer' }}
        >
          {soloConSaldo ? 'Con saldo' : 'Todas'}
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '7px' }}>
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '12px', padding: '9px' }}>
          <div style={{ fontSize: '9.5px', fontWeight: 800, color: '#991b1b' }}>POR COBRAR</div>
          <div style={{ fontSize: '14px', fontWeight: 900, color: '#dc2626' }}>{fmtUsd(kpis.saldo)}</div>
          <div style={{ fontSize: '10px', color: '#b91c1c' }}>{kpis.compConSaldo} cías</div>
        </div>
        <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '12px', padding: '9px' }}>
          <div style={{ fontSize: '9.5px', fontWeight: 800, color: '#065f46' }}>ABONADO</div>
          <div style={{ fontSize: '14px', fontWeight: 900, color: '#047857' }}>{fmtUsd(kpis.abonado)}</div>
        </div>
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '9px' }}>
          <div style={{ fontSize: '9.5px', fontWeight: 800, color: '#64748b' }}>FACTURADO</div>
          <div style={{ fontSize: '14px', fontWeight: 900, color: '#0f172a' }}>{fmtUsd(kpis.facturado)}</div>
        </div>
      </div>

      <input
        type="text"
        placeholder="🔍 Buscar compañía..."
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        style={{ width: '100%', padding: '10px 12px', borderRadius: '12px', border: '1.5px solid #cbd5e1', background: '#fff', fontSize: '13px' }}
      />

      {cargando ? (
        <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', fontWeight: 700 }}>Cargando cobranzas...</div>
      ) : companiasFiltradas.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', fontWeight: 700 }}>Sin cuentas pendientes para el filtro.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
          {companiasFiltradas.map((c) => {
            const cId = Number(c.companiaId ?? c.id);
            const nom = c.companiaNombre ?? c.CompaniaNombre ?? c.nombre;
            const fact = Number(c.totalFacturadoUSD ?? c.TotalFacturadoUSD ?? 0);
            const ab = Number(c.totalAbonadoUSD ?? c.TotalAbonadoUSD ?? 0);
            const sal = Math.max(0, Number(c.saldoPendienteUSD ?? c.SaldoPendienteUSD ?? 0));
            const pct = fact > 0 ? Math.min(100, Math.round((ab / fact) * 100)) : 100;
            return (
              <div
                key={cId}
                onClick={() => setCompSeleccionada(c)}
                style={{
                  background: '#ffffff',
                  borderRadius: '14px',
                  padding: '13px 14px',
                  border: sal > 0.01 ? '1.5px solid #fecaca' : '1px solid #bbf7d0',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>🏭 {nom}</div>
                  <div style={{ fontSize: '15px', fontWeight: 900, color: sal > 0.01 ? '#dc2626' : '#059669' }}>
                    {sal > 0.01 ? fmtUsd(sal) : '✓ Al día'}
                  </div>
                </div>
                <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>
                  Facturado: {fmtUsd(fact)} • Abonado: {fmtUsd(ab)} ({pct}%) → Toca para ver semanas
                </div>
                <div style={{ width: '100%', height: '6px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: sal <= 0.01 ? '#10b981' : '#0ea5e9' }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
