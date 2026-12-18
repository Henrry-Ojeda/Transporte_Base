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

export type AdminGestionSeccion =
  | null
  | 'BCV'
  | 'SEMANAS'
  | 'FINCAS'
  | 'PROPIETARIOS'
  | 'ADELANTOS'
  | 'ABONOS_COMPANIAS';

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
  const [cargandoKpis, setCargandoKpis] = useState(false);

  const verBcv = tienePermiso('HISTORIAL_BCV_VER', 'CONFIGURACION_VER', 'ADMINISTRACION_VER');
  const verSemanas = tienePermiso('CICLOS_VER', 'SEMANAS_VER', 'ADMINISTRACION_VER');
  const verFincas = tienePermiso('FINCAS_VER', 'ADMINISTRACION_VER');
  const verPropietarios = tienePermiso('PROPIETARIOS_VER', 'FINCAS_VER', 'ADMINISTRACION_VER');
  const verAdelantos = tienePermiso('ADELANTOS_VER', 'ADELANTOS_FINCAS_VER', 'LIQUIDACIONES_VER', 'ADMINISTRACION_VER');
  const verAbonos = tienePermiso('ABONOS_COMPANIAS_VER', 'COMPANIAS_VER', 'ADMINISTRACION_VER');

  const cargarKpis = useCallback(async () => {
    setCargandoKpis(true);
    try {
      const [bcvRes, ciclosRes, fincasRes, propsRes, adRes, adPersRes, semCobRes] = await Promise.all([
        verBcv ? bcvApi.getTasaHoy().catch(() => null) : Promise.resolve(null),
        verSemanas ? finanzasApi.getCiclos().catch(() => []) : Promise.resolve([]),
        verFincas ? catalogosApi.getFincas(false).catch(() => []) : Promise.resolve([]),
        verPropietarios ? catalogosApi.getPropietarios().catch(() => []) : Promise.resolve([]),
        verAdelantos ? finanzasApi.getAdelantos().catch(() => []) : Promise.resolve([]),
        verAdelantos ? apiClient.get('/pagos-usuarios/adelantos').then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []) : Promise.resolve([]),
        verAbonos ? apiClient.get('/catalogos/companias/resumen-cobranzas-semanas').then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []) : Promise.resolve([]),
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
    } finally {
      setCargandoKpis(false);
    }
  }, [verBcv, verSemanas, verFincas, verPropietarios, verAdelantos, verAbonos]);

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

  const cardStyle: React.CSSProperties = {
    background: '#ffffff',
    borderRadius: '16px',
    padding: '13px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 2px 8px rgba(15,23,42,0.05)',
    textAlign: 'left',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    gap: '8px',
    minHeight: '112px',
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
            Finanzas, catálogos, semanas y tasas BCV en tiempo real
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

      {/* Bloque 1: Finanzas & Cobros */}
      {(verAbonos || verAdelantos || verBcv) && (
        <div>
          <div style={{ fontSize: '11px', fontWeight: 900, color: '#64748b', letterSpacing: '0.06em', marginBottom: '8px' }}>
            FINANZAS Y COBROS
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            {verAbonos && (
              <button type="button" onClick={() => onCambiarSeccion('ABONOS_COMPANIAS')} style={{ ...cardStyle, borderColor: '#fecaca' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                  <span style={{ width: '34px', height: '34px', borderRadius: '10px', background: '#fef2f2', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px' }}>
                    <i className="fa-solid fa-hand-holding-dollar"></i>
                  </span>
                  <span style={{ fontSize: '10px', fontWeight: 800, color: '#dc2626', background: '#fee2e2', padding: '2px 7px', borderRadius: '999px' }}>
                    {kpiCompSaldoCount} cías
                  </span>
                </div>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 900, color: '#0f172a' }}>Abonos Compañías</div>
                  <div style={{ fontSize: '14px', fontWeight: 900, color: '#dc2626', marginTop: '2px' }}>
                    {fmtUsd(kpiCobrarTotal)}
                  </div>
                  <div style={{ fontSize: '10px', color: '#64748b' }}>Saldo por cobrar</div>
                </div>
              </button>
            )}

            {verAdelantos && (
              <button type="button" onClick={() => onCambiarSeccion('ADELANTOS')} style={{ ...cardStyle, borderColor: '#fde68a' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                  <span style={{ width: '34px', height: '34px', borderRadius: '10px', background: '#fffbeb', color: '#d97706', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px' }}>
                    <i className="fa-solid fa-money-bill-transfer"></i>
                  </span>
                  <span style={{ fontSize: '10px', fontWeight: 800, color: '#b45309', background: '#fef3c7', padding: '2px 7px', borderRadius: '999px' }}>
                    {kpiAdelantosCount} activos
                  </span>
                </div>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 900, color: '#0f172a' }}>Adelantos y Amort.</div>
                  <div style={{ fontSize: '14px', fontWeight: 900, color: '#b45309', marginTop: '2px' }}>
                    {fmtUsd(kpiAdelantosPend)}
                  </div>
                  <div style={{ fontSize: '10px', color: '#64748b' }}>Por recuperar</div>
                </div>
              </button>
            )}

            {verBcv && (
              <button type="button" onClick={() => onCambiarSeccion('BCV')} style={{ ...cardStyle, borderColor: '#a7f3d0', gridColumn: verAbonos && verAdelantos ? '1 / -1' : undefined, minHeight: '92px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#ecfdf5', color: '#059669', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '17px' }}>
                      <i className="fa-solid fa-dollar-sign"></i>
                    </span>
                    <div>
                      <div style={{ fontSize: '13.5px', fontWeight: 900, color: '#0f172a' }}>Historial Tasas BCV</div>
                      <div style={{ fontSize: '11px', color: '#64748b' }}>Sincronización oficial y calculadora USD ⇄ Bs</div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '15px', fontWeight: 900, color: '#047857' }}>
                      Bs. {kpiBcv > 0 ? kpiBcv.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}
                    </div>
                    <div style={{ fontSize: '10px', fontWeight: 800, color: '#059669' }}>Tasa hoy →</div>
                  </div>
                </div>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Bloque 2: Operación & Catálogos */}
      {(verSemanas || verFincas || verPropietarios) && (
        <div>
          <div style={{ fontSize: '11px', fontWeight: 900, color: '#64748b', letterSpacing: '0.06em', marginBottom: '8px' }}>
            OPERACIÓN Y CATÁLOGOS
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            {verSemanas && (
              <button type="button" onClick={() => onCambiarSeccion('SEMANAS')} style={{ ...cardStyle, borderColor: '#bfdbfe' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                  <span style={{ width: '34px', height: '34px', borderRadius: '10px', background: '#eff6ff', color: '#2563eb', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px' }}>
                    <i className="fa-solid fa-calendar-week"></i>
                  </span>
                  <span style={{ fontSize: '10px', fontWeight: 800, color: '#166534', background: '#dcfce7', padding: '2px 7px', borderRadius: '999px' }}>
                    {kpiSemanasAbiertas} abierta(s)
                  </span>
                </div>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 900, color: '#0f172a' }}>Semanas Operativas</div>
                  <div style={{ fontSize: '12px', fontWeight: 800, color: '#1d4ed8', marginTop: '2px' }}>{kpiSemana}</div>
                </div>
              </button>
            )}

            {verFincas && (
              <button type="button" onClick={() => onCambiarSeccion('FINCAS')} style={{ ...cardStyle, borderColor: '#bbf7d0' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                  <span style={{ width: '34px', height: '34px', borderRadius: '10px', background: '#f0fdf4', color: '#16a34a', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px' }}>
                    <i className="fa-solid fa-cow"></i>
                  </span>
                  {kpiFincasSinGps > 0 && (
                    <span style={{ fontSize: '9.5px', fontWeight: 800, color: '#92400e', background: '#fef3c7', padding: '2px 6px', borderRadius: '999px' }}>
                      {kpiFincasSinGps} sin GPS
                    </span>
                  )}
                </div>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 900, color: '#0f172a' }}>Fincas</div>
                  <div style={{ fontSize: '13px', fontWeight: 800, color: '#15803d', marginTop: '2px' }}>
                    {kpiFincasActivas} activas
                  </div>
                  <div style={{ fontSize: '10px', color: '#64748b' }}>Precios + GPS en sitio</div>
                </div>
              </button>
            )}

            {verPropietarios && (
              <button type="button" onClick={() => onCambiarSeccion('PROPIETARIOS')} style={{ ...cardStyle, borderColor: '#ddd6fe', gridColumn: '1 / -1', minHeight: '86px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#f5f3ff', color: '#7c3aed', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px' }}>
                      <i className="fa-solid fa-users"></i>
                    </span>
                    <div>
                      <div style={{ fontSize: '13.5px', fontWeight: 900, color: '#0f172a' }}>Propietarios</div>
                      <div style={{ fontSize: '11px', color: '#64748b' }}>Directorio, datos bancarios, WhatsApp y fincas</div>
                    </div>
                  </div>
                  <div style={{ fontSize: '15px', fontWeight: 900, color: '#6d28d9' }}>{kpiPropietarios} →</div>
                </div>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
