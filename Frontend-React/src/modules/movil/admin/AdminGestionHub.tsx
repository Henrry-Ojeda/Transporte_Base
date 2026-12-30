import React, { useCallback, useEffect, useState } from 'react';
import apiClient from '@/api/client';
import { bcvApi } from '@/api/bcv.api';
import { finanzasApi } from '@/api/finanzas.api';
import { catalogosApi } from '@/api/catalogos.api';
import { AdminBcvMovilView } from './AdminBcvMovilView';
import { AdminSemanasMovilView } from './AdminSemanasMovilView';
import { AdminPropietariosMovilView } from './AdminPropietariosMovilView';
import { AdminFincasMovilView } from './AdminFincasMovilView';
import { AdminAdelantosMovilView } from './AdminAdelantosMovilView';
import { AdminAbonosCompaniasMovilView } from './AdminAbonosCompaniasMovilView';
import { AdminLiquidacionesMovilView } from './AdminLiquidacionesMovilView';
import { AdminAccesosMovilView } from './AdminAccesosMovilView';
import { NotificacionesConfigPanel } from '@/modules/sistema/NotificacionesConfigPanel';

export type AdminGestionSeccion =
  | null
  | 'BCV'
  | 'SEMANAS'
  | 'FINCAS'
  | 'PROPIETARIOS'
  | 'ADELANTOS'
  | 'ABONOS_COMPANIAS'
  | 'LIQUIDACIONES'
  | 'ACCESOS'
  | 'NOTIFICACIONES';

interface Props {
  seccionActiva: AdminGestionSeccion;
  onCambiarSeccion: (sec: AdminGestionSeccion) => void;
  tasaBcvHoy: number;
  semanaActivaCodigo?: string;
  tieneBufala: boolean;
  /** Evaluadores 100% dinámicos basados en TB_ROL_PERMISOS (Cero Hardcodeo) */
  tienePermiso: (...codigos: string[]) => boolean;
  onRefrescarHeader?: () => void;
}

const fmtUsd = (n: number) =>
  `$${Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const AdminGestionHub: React.FC<Props> = ({
  seccionActiva,
  onCambiarSeccion,
  tasaBcvHoy,
  semanaActivaCodigo,
  tieneBufala,
  tienePermiso,
  onRefrescarHeader,
}) => {
  const [tabHub, setTabHub] = useState<'FINANZAS' | 'OPERACION'>('FINANZAS');
  const [kpiBcv, setKpiBcv] = useState<number>(tasaBcvHoy);
  const [kpiSemana, setKpiSemana] = useState<string>(semanaActivaCodigo || '—');
  const [kpiSemanasAbiertas, setKpiSemanasAbiertas] = useState<number>(0);
  const [kpiFincasActivas, setKpiFincasActivas] = useState<number>(0);
  const [kpiFincasSinGps, setKpiFincasSinGps] = useState<number>(0);
  const [kpiPropietarios, setKpiPropietarios] = useState<number>(0);
  const [kpiAdelantosPend, setKpiAdelantosPend] = useState<number>(0);
  const [kpiAdelantosCount, setKpiAdelantosCount] = useState<number>(0);
  const [kpiCobrarTotal, setKpiCobrarTotal] = useState<number>(0);
  const [kpiCompSaldoCount, setKpiCompSaldoCount] = useState<number>(0);
  const [kpiLiqPendUsd, setKpiLiqPendUsd] = useState<number>(0);
  const [kpiLiqPendCount, setKpiLiqPendCount] = useState<number>(0);
  const [cargandoKpis, setCargandoKpis] = useState(false);

  const verBcv = tienePermiso('HISTORIAL_BCV_VER', 'CONFIGURACION_VER', 'ADMINISTRACION_VER');
  const verSemanas = tienePermiso('CICLOS_VER', 'SEMANAS_VER', 'ADMINISTRACION_VER');
  const verFincas = tienePermiso('FINCAS_VER', 'ADMINISTRACION_VER');
  const verPropietarios = tienePermiso('PROPIETARIOS_VER', 'FINCAS_VER', 'ADMINISTRACION_VER');
  const verAdelantos = tienePermiso('ADELANTOS_VER', 'ADELANTOS_FINCAS_VER', 'LIQUIDACIONES_VER', 'ADMINISTRACION_VER');
  const verAbonos = tienePermiso('ABONOS_COMPANIAS_VER', 'COMPANIAS_VER', 'ADMINISTRACION_VER');
  const verLiquidaciones = tienePermiso('LIQUIDACIONES_VER', 'ADMINISTRACION_VER');
  const verAccesos = tienePermiso('USUARIOS_VER', 'ADMINISTRACION_VER');
  const verNotificaciones = tienePermiso('CONFIGURACION_VER', 'ADMINISTRACION_VER');

  const cargarKpis = useCallback(async () => {
    setCargandoKpis(true);
    try {
      const [bcvRes, ciclosRes, fincasRes, propsRes, adRes, adPersRes, semCobRes, preliqRes] = await Promise.all([
        verBcv ? bcvApi.getTasaHoy().catch(() => null) : Promise.resolve(null),
        verSemanas || verLiquidaciones ? finanzasApi.getCiclos().catch(() => []) : Promise.resolve([]),
        verFincas ? catalogosApi.getFincas(false).catch(() => []) : Promise.resolve([]),
        verPropietarios ? catalogosApi.getPropietarios().catch(() => []) : Promise.resolve([]),
        verAdelantos ? finanzasApi.getAdelantos().catch(() => []) : Promise.resolve([]),
        verAdelantos ? apiClient.get('/pagos-usuarios/adelantos').then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []) : Promise.resolve([]),
        verAbonos ? apiClient.get('/catalogos/companias/resumen-cobranzas-semanas').then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []) : Promise.resolve([]),
        verLiquidaciones ? finanzasApi.getPreliquidacion().catch(() => []) : Promise.resolve([]),
      ]);

      if (bcvRes && Number(bcvRes.tasaDolarBs || bcvRes.tasa || 0) > 0) {
        setKpiBcv(Number(bcvRes.tasaDolarBs || bcvRes.tasa));
      }
      if (Array.isArray(ciclosRes)) {
        const abiertas = ciclosRes.filter((c: any) => String(c.estado || '').toUpperCase() === 'ABIERTO');
        setKpiSemanasAbiertas(abiertas.length);
        if (abiertas[0]?.codigo) setKpiSemana(abiertas[0].codigo);
      }
      if (Array.isArray(fincasRes)) {
        const act = fincasRes.filter((f: any) => f.activo !== false);
        setKpiFincasActivas(act.length);
        setKpiFincasSinGps(
          act.filter((f: any) => {
            const lat = Number(f.latitud ?? f.Latitud ?? 0);
            const lng = Number(f.longitud ?? f.Longitud ?? 0);
            return Math.abs(lat) <= 0.001 && Math.abs(lng) <= 0.001;
          }).length
        );
      }
      if (Array.isArray(propsRes)) setKpiPropietarios(propsRes.length);
      {
        const todosAd = [...(Array.isArray(adRes) ? adRes : []), ...(Array.isArray(adPersRes) ? adPersRes : [])];
        const vistos = new Set<number>();
        const conDeuda = todosAd.filter((a: any) => {
          const id = Number(a.id ?? a.Id ?? 0);
          if (id > 0 && vistos.has(id)) return false;
          if (id > 0) vistos.add(id);
          const est = String(a.estado ?? a.Estado ?? '').toUpperCase();
          if (['CANCELADO', 'ANULADO', 'PAGADO'].includes(est)) return false;
          const pend = Number(a.montoPendienteUSD ?? a.MontoPendienteUSD ?? a.saldoPendienteUSD ?? a.SaldoPendienteUSD ?? 0);
          return pend > 0.01;
        });
        setKpiAdelantosCount(conDeuda.length);
        setKpiAdelantosPend(
          conDeuda.reduce(
            (s: number, a: any) =>
              s + Number(a.montoPendienteUSD ?? a.MontoPendienteUSD ?? a.saldoPendienteUSD ?? a.SaldoPendienteUSD ?? 0),
            0
          )
        );
      }
      if (Array.isArray(semCobRes)) {
        const porComp = new Map<number, number>();
        semCobRes.forEach((s: any) => {
          const cid = Number(s.CompaniaId ?? s.companiaId ?? 0);
          const sal = Number(s.SaldoPendienteUSD ?? s.saldoPendienteUSD ?? 0);
          if (cid > 0 && sal > 0.01) porComp.set(cid, (porComp.get(cid) || 0) + sal);
        });
        let total = 0;
        porComp.forEach((v) => {
          total += v;
        });
        setKpiCompSaldoCount(porComp.size);
        setKpiCobrarTotal(total);
      }
      if (Array.isArray(preliqRes)) {
        const pend = preliqRes.filter((p: any) => !(p.pagado && !p.esPagadoParcial));
        setKpiLiqPendCount(pend.length);
        setKpiLiqPendUsd(pend.reduce((s: number, p: any) => s + Number(p.totalNetoUSD || 0), 0));
      }
    } finally {
      setCargandoKpis(false);
    }
  }, [verBcv, verSemanas, verFincas, verPropietarios, verAdelantos, verAbonos, verLiquidaciones]);

  useEffect(() => {
    if (!seccionActiva) cargarKpis();
  }, [seccionActiva, cargarKpis]);

  useEffect(() => {
    if (tasaBcvHoy > 0) setKpiBcv(tasaBcvHoy);
  }, [tasaBcvHoy]);

  if (seccionActiva === 'BCV' && verBcv) {
    return (
      <AdminBcvMovilView
        onBack={() => onCambiarSeccion(null)}
        puedeCrear={tienePermiso('HISTORIAL_BCV_CREAR', 'CONFIGURACION_EDITAR')}
        puedeEditar={tienePermiso('HISTORIAL_BCV_EDITAR', 'CONFIGURACION_EDITAR')}
        puedeEliminar={tienePermiso('HISTORIAL_BCV_ELIMINAR', 'CONFIGURACION_ELIMINAR')}
        onTasaActualizada={(t) => {
          setKpiBcv(t);
          onRefrescarHeader?.();
        }}
      />
    );
  }
  if (seccionActiva === 'SEMANAS' && verSemanas) {
    return (
      <AdminSemanasMovilView
        onBack={() => onCambiarSeccion(null)}
        puedeCrear={tienePermiso('CICLOS_CREAR', 'SEMANAS_CREAR', 'ADMINISTRACION_VER')}
        puedeEditar={tienePermiso('CICLOS_EDITAR', 'SEMANAS_EDITAR', 'ADMINISTRACION_VER')}
        puedeEliminar={tienePermiso('CICLOS_ELIMINAR', 'SEMANAS_ELIMINAR')}
        tasaBcvHoy={kpiBcv || tasaBcvHoy}
        onSemanaActualizada={() => {
          cargarKpis();
          onRefrescarHeader?.();
        }}
      />
    );
  }
  if (seccionActiva === 'PROPIETARIOS' && verPropietarios) {
    return (
      <AdminPropietariosMovilView
        onBack={() => onCambiarSeccion(null)}
        puedeCrear={tienePermiso('PROPIETARIOS_CREAR', 'PROPIETARIOS_VER', 'FINCAS_CREAR')}
        puedeEditar={tienePermiso('PROPIETARIOS_EDITAR', 'PROPIETARIOS_VER', 'FINCAS_EDITAR')}
        puedeEliminar={tienePermiso('PROPIETARIOS_ELIMINAR', 'PROPIETARIOS_VER')}
      />
    );
  }
  if (seccionActiva === 'FINCAS' && verFincas) {
    return (
      <AdminFincasMovilView
        onBack={() => onCambiarSeccion(null)}
        puedeCrear={tienePermiso('FINCAS_CREAR')}
        puedeEditar={tienePermiso('FINCAS_EDITAR')}
        tieneBufala={tieneBufala}
      />
    );
  }
  if (seccionActiva === 'ADELANTOS' && verAdelantos) {
    return (
      <AdminAdelantosMovilView
        onBack={() => onCambiarSeccion(null)}
        puedeCrear={tienePermiso('ADELANTOS_CREAR', 'ADELANTOS_FINCAS_CREAR', 'ADELANTOS_VER')}
        puedeEliminar={tienePermiso('ADELANTOS_ELIMINAR', 'ADELANTOS_FINCAS_ELIMINAR')}
        tasaBcvHoy={kpiBcv || tasaBcvHoy}
      />
    );
  }
  if (seccionActiva === 'ABONOS_COMPANIAS' && verAbonos) {
    return (
      <AdminAbonosCompaniasMovilView
        onBack={() => onCambiarSeccion(null)}
        puedeCrear={tienePermiso('ABONOS_COMPANIAS_CREAR')}
        puedeEliminar={tienePermiso('ABONOS_COMPANIAS_ELIMINAR')}
        tasaBcvHoy={kpiBcv || tasaBcvHoy}
      />
    );
  }
  if (seccionActiva === 'LIQUIDACIONES' && verLiquidaciones) {
    return (
      <AdminLiquidacionesMovilView
        onBack={() => onCambiarSeccion(null)}
        puedeEditar={tienePermiso('LIQUIDACIONES_EDITAR', 'LIQUIDACIONES_VER')}
        tieneBufala={tieneBufala}
      />
    );
  }
  if (seccionActiva === 'ACCESOS' && verAccesos) {
    return <AdminAccesosMovilView onBack={() => onCambiarSeccion(null)} />;
  }
  if (seccionActiva === 'NOTIFICACIONES' && verNotificaciones) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <button
          type="button"
          onClick={() => onCambiarSeccion(null)}
          style={{
            alignSelf: 'flex-start',
            background: '#0f172a',
            color: '#f8fafc',
            border: 'none',
            borderRadius: '10px',
            padding: '8px 14px',
            fontSize: '12.5px',
            fontWeight: 800,
            cursor: 'pointer',
          }}
        >
          ← Volver a Gestión
        </button>
        <NotificacionesConfigPanel compacto />
      </div>
    );
  }

  const rowCardStyle: React.CSSProperties = {
    background: '#ffffff',
    borderRadius: '16px',
    padding: '14px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 2px 8px rgba(15,23,42,0.04)',
    textAlign: 'left',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    width: '100%',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* Banner Hub */}
      <div
        style={{
          background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
          borderRadius: '18px',
          padding: '15px 16px',
          color: '#fff',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <div>
          <div style={{ fontSize: '10px', fontWeight: 800, color: '#38bdf8', letterSpacing: '0.09em' }}>
            PANEL GERENCIAL MÓVIL
          </div>
          <div style={{ fontSize: '17px', fontWeight: 900, marginTop: '2px' }}>Centro de Gestión</div>
          <div style={{ fontSize: '11.5px', color: '#94a3b8', marginTop: '2px' }}>
            Liquidaciones, cobranzas, catálogos, semanas y BCV
          </div>
        </div>
        <button
          type="button"
          onClick={cargarKpis}
          style={{
            background: 'rgba(255,255,255,0.12)',
            border: 'none',
            borderRadius: '10px',
            color: '#fff',
            width: '36px',
            height: '36px',
            cursor: 'pointer',
          }}
          title="Actualizar indicadores"
        >
          <i className={`fa-solid fa-rotate ${cargandoKpis ? 'fa-spin' : ''}`}></i>
        </button>
      </div>

      {/* Selector 2 pestañas 1:1 Expo (Finanzas | Operación) */}
      <div style={{ display: 'flex', background: '#e2e8f0', borderRadius: '14px', padding: '4px', gap: '4px' }}>
        <button
          type="button"
          onClick={() => setTabHub('FINANZAS')}
          style={{
            flex: 1,
            padding: '10px',
            borderRadius: '11px',
            border: 'none',
            background: tabHub === 'FINANZAS' ? '#0f172a' : 'transparent',
            color: tabHub === 'FINANZAS' ? '#ffffff' : '#475569',
            fontWeight: 900,
            fontSize: '13px',
            cursor: 'pointer',
          }}
        >
          💰 Finanzas
        </button>
        <button
          type="button"
          onClick={() => setTabHub('OPERACION')}
          style={{
            flex: 1,
            padding: '10px',
            borderRadius: '11px',
            border: 'none',
            background: tabHub === 'OPERACION' ? '#0f172a' : 'transparent',
            color: tabHub === 'OPERACION' ? '#ffffff' : '#475569',
            fontWeight: 900,
            fontSize: '13px',
            cursor: 'pointer',
          }}
        >
          ⚙️ Operación
        </button>
      </div>

      {tabHub === 'FINANZAS' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {verLiquidaciones && (
            <button type="button" onClick={() => onCambiarSeccion('LIQUIDACIONES')} style={rowCardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: 0 }}>
                <span style={{ width: '44px', height: '44px', borderRadius: '13px', background: '#dcfce7', color: '#047857', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>
                  💳
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>Liquidaciones</div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>Pagos a fincas, detalle diario y recibo WhatsApp</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: '14px', fontWeight: 900, color: kpiLiqPendCount > 0 ? '#b45309' : '#059669' }}>
                  {fmtUsd(kpiLiqPendUsd)}
                </div>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b' }}>
                  {kpiLiqPendCount > 0 ? `${kpiLiqPendCount} pend. ›` : 'Al día ›'}
                </div>
              </div>
            </button>
          )}

          {verAbonos && (
            <button type="button" onClick={() => onCambiarSeccion('ABONOS_COMPANIAS')} style={rowCardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: 0 }}>
                <span style={{ width: '44px', height: '44px', borderRadius: '13px', background: '#fee2e2', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>
                  🏭
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>Abonos a Compañías</div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>Cobranzas, historial, abonos y deudas viejas</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: '14px', fontWeight: 900, color: kpiCobrarTotal > 0.01 ? '#dc2626' : '#059669' }}>
                  {fmtUsd(kpiCobrarTotal)}
                </div>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b' }}>{kpiCompSaldoCount} con saldo ›</div>
              </div>
            </button>
          )}

          {verAdelantos && (
            <button type="button" onClick={() => onCambiarSeccion('ADELANTOS')} style={rowCardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: 0 }}>
                <span style={{ width: '44px', height: '44px', borderRadius: '13px', background: '#fef3c7', color: '#b45309', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>
                  💵
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>Adelantos y Amortizaciones</div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>Productores, personal, cuotas y abonos</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: '14px', fontWeight: 900, color: kpiAdelantosPend > 0.01 ? '#b45309' : '#059669' }}>
                  {fmtUsd(kpiAdelantosPend)}
                </div>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b' }}>{kpiAdelantosCount} activos ›</div>
              </div>
            </button>
          )}

          {verBcv && (
            <button type="button" onClick={() => onCambiarSeccion('BCV')} style={rowCardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: 0 }}>
                <span style={{ width: '44px', height: '44px', borderRadius: '13px', background: '#d1fae5', color: '#047857', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>
                  💲
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>Historial Tasas BCV</div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>Sincronización diaria y calculadora USD ⇄ Bs</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: '14px', fontWeight: 900, color: '#047857' }}>
                  Bs. {kpiBcv > 0 ? kpiBcv.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
                </div>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b' }}>Ver historial ›</div>
              </div>
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {verSemanas && (
            <button type="button" onClick={() => onCambiarSeccion('SEMANAS')} style={rowCardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: 0 }}>
                <span style={{ width: '44px', height: '44px', borderRadius: '13px', background: '#dbeafe', color: '#1d4ed8', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>
                  📅
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>Semanas Operativas</div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>Abrir, cerrar, reabrir y crear ciclos</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: '13.5px', fontWeight: 900, color: '#1d4ed8' }}>{kpiSemana}</div>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b' }}>{kpiSemanasAbiertas} abierta(s) ›</div>
              </div>
            </button>
          )}

          {verFincas && (
            <button type="button" onClick={() => onCambiarSeccion('FINCAS')} style={rowCardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: 0 }}>
                <span style={{ width: '44px', height: '44px', borderRadius: '13px', background: '#dcfce7', color: '#15803d', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>
                  🐄
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>Fincas</div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>Catálogo, precios (Vaca/Búfala) y GPS en sitio</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: '14px', fontWeight: 900, color: '#15803d' }}>{kpiFincasActivas}</div>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b' }}>
                  {kpiFincasSinGps > 0 ? `${kpiFincasSinGps} sin GPS ›` : 'Activas ›'}
                </div>
              </div>
            </button>
          )}

          {verPropietarios && (
            <button type="button" onClick={() => onCambiarSeccion('PROPIETARIOS')} style={rowCardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: 0 }}>
                <span style={{ width: '44px', height: '44px', borderRadius: '13px', background: '#ede9fe', color: '#6d28d9', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>
                  👥
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>Propietarios</div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>Directorio, datos bancarios y WhatsApp</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: '14px', fontWeight: 900, color: '#6d28d9' }}>{kpiPropietarios}</div>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b' }}>Registrados ›</div>
              </div>
            </button>
          )}

          {verAccesos && (
            <button type="button" onClick={() => onCambiarSeccion('ACCESOS')} style={rowCardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: 0 }}>
                <span style={{ width: '44px', height: '44px', borderRadius: '13px', background: '#e0f2fe', color: '#0284c7', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>
                  📱
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>Accesos Móviles</div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>Generar códigos de vinculación (6 dígitos)</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: '13.5px', fontWeight: 900, color: '#0284c7' }}>PIN 6D</div>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b' }}>Gestionar ›</div>
              </div>
            </button>
          )}

          {verNotificaciones && (
            <button type="button" onClick={() => onCambiarSeccion('NOTIFICACIONES')} style={rowCardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: 0 }}>
                <span style={{ width: '44px', height: '44px', borderRadius: '13px', background: '#fef3c7', color: '#b45309', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', flexShrink: 0 }}>
                  🔔
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '14.5px', fontWeight: 900, color: '#0f172a' }}>Notificaciones</div>
                  <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>Personalizar Campana, Push y roles por evento</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontSize: '13px', fontWeight: 900, color: '#b45309' }}>Reglas</div>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b' }}>Configurar ›</div>
              </div>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
