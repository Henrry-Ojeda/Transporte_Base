import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/stores/authStore';
import { useThemeStore } from '@/stores/themeStore';
import apiClient from '@/api/client';
import { bcvApi } from '@/api/bcv.api';
import { NotificacionesPopover } from './NotificacionesPopover';
import Swal from 'sweetalert2';
import { QrDescargaAppModal } from '@/components/common/QrDescargaAppModal';
import { updateAppIcon } from '@/utils/pwaIcons';

interface HeaderProps {
  onToggleSidebar: () => void;
}

interface BcvResponse {
  tieneTasaHoy: boolean;
  tasaDolarBs: number;
  fecha?: string;
  fuente?: string;
}

interface CicloActivoResponse {
  id?: number;
  codigo?: string;
  numeroSemana?: number;
  semana?: number;
  año?: number;
  fechaInicio?: string;
  fechaFin?: string;
}

export const Header: React.FC<HeaderProps> = ({ onToggleSidebar }) => {
  const navigate = useNavigate();
  const { user, logout, isAppHijo, hasTenantModule, hasPermission, isAdmin } = useAuthStore();
  const { theme, toggleTheme } = useThemeStore();
  const esHijo = isAppHijo();
  const rolVisible = esHijo && (user?.rol === 'SUPERADMIN' || user?.esSuperAdmin) ? 'ADMIN' : (user?.rol || 'ADMIN');
  const queryClient = useQueryClient();
  const [sincronizandoBcv, setSincronizandoBcv] = useState(false);
  const [modalQrApp, setModalQrApp] = useState(false);
  const mostrarQrApp = hasTenantModule('MOD_APP_MOVIL');
  const puedeVerYGestionarBcv = isAdmin() || hasPermission('HISTORIAL_BCV_VER') || hasPermission('DASHBOARD_VER');

  // Query Tasa BCV (Solo para usuarios autorizados; Chofer y Receptor no gestionan montos ni tasas)
  const { data: bcvData, isLoading: loadingBcv, refetch: refetchBcv } = useQuery<BcvResponse>({
    queryKey: ['bcv-hoy'],
    queryFn: async () => {
      const res = await apiClient.get<BcvResponse>('/bcv/hoy');
      return res.data;
    },
    enabled: !!user && puedeVerYGestionarBcv,
    staleTime: 1000 * 60 * 10,
    refetchInterval: 1000 * 60 * 15,
  });

  // Query Ciclo Activo
  const { data: cicloData, isLoading: loadingCiclo } = useQuery<CicloActivoResponse>({
    queryKey: ['ciclo-activo'],
    queryFn: async () => {
      try {
        const res = await apiClient.get<CicloActivoResponse>('/ciclos/activo');
        return res.data;
      } catch {
        const fallback = await apiClient.get<CicloActivoResponse>('/catalogos/ciclo-activo');
        return fallback.data;
      }
    },
    enabled: !!user,
    staleTime: 1000 * 60 * 30,
  });

  // Query Empresa Config (100% dinámico desde BD)
  const { data: empresaConfig } = useQuery({
    queryKey: ['empresa-config'],
    queryFn: async () => {
      try {
        const res = await apiClient.get<any>('/catalogos/empresa');
        return res.data;
      } catch {
        return null;
      }
    },
    enabled: !!user,
  });

  useEffect(() => {
    const nomEmp = (empresaConfig?.nombre || empresaConfig?.nombreEmpresa || '').trim();
    if (nomEmp || empresaConfig?.logoUrl) {
      if (nomEmp) {
        try {
          localStorage.setItem('app_empresa_nombre', nomEmp);
        } catch {}
      }
      updateAppIcon(empresaConfig?.logoUrl, nomEmp || 'TrazaLac');
    }
  }, [empresaConfig?.logoUrl, empresaConfig?.nombre, empresaConfig?.nombreEmpresa]);

  const handleSyncBcv = async () => {
    if (!puedeVerYGestionarBcv) return;
    if (sincronizandoBcv) return;
    setSincronizandoBcv(true);
    try {
      const res = await bcvApi.sincronizarTasaBcvLive();
      await queryClient.invalidateQueries({ queryKey: ['bcv-hoy'] });
      await queryClient.invalidateQueries({ queryKey: ['bcv-hoy-reportes'] });
      await queryClient.invalidateQueries({ queryKey: ['historial-bcv'] });
      await queryClient.invalidateQueries({ queryKey: ['reporte-dinamico'] });
      await refetchBcv();
      Swal.fire({
        icon: 'success',
        title: '¡Tasa BCV Sincronizada!',
        html: `<strong>Tasa oficial:</strong> Bs. ${res.tasa.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}<br/><small style="color: #64748b;">Fuente: ${res.fuente} (${res.fecha})</small>`,
        confirmButtonColor: '#2563eb',
        confirmButtonText: 'Entendido',
      });
    } catch (err: any) {
      let mensajeError = err?.response?.data?.message || err?.message || '';
      if (typeof err?.response?.data === 'string' && err.response.data.includes('<html')) {
        mensajeError = 'El servidor no pudo procesar la sincronización en este momento (Servidor ocupado o respuesta 502). Intente nuevamente en unos instantes.';
      } else if (typeof mensajeError === 'string' && (mensajeError.includes('<html') || mensajeError.includes('<!DOCTYPE') || mensajeError.includes('502 Bad Gateway'))) {
        mensajeError = 'Servicio de sincronización no disponible temporalmente. Intente nuevamente en unos minutos.';
      } else if (!mensajeError) {
        mensajeError = 'No se pudo conectar a los servicios de tasa BCV en vivo.';
      }

      Swal.fire({
        icon: 'error',
        title: 'Error de sincronización',
        text: mensajeError,
        confirmButtonColor: '#ef4444',
      });
    } finally {
      setSincronizandoBcv(false);
    }
  };

  const tasa = bcvData?.tasaDolarBs ?? 0;

  // Cálculo ISO 8601 robusto de semana
  let computedWeek = 0;
  let computedYear = 0;
  const fechaRef = cicloData?.fechaInicio;
  if (fechaRef) {
    const d = new Date(fechaRef);
    if (!isNaN(d.getTime())) {
      const target = new Date(d.valueOf());
      const dayNr = (d.getDay() + 6) % 7;
      target.setDate(target.getDate() - dayNr + 3);
      const firstThursday = target.valueOf();
      target.setMonth(0, 1);
      if (target.getDay() !== 4) {
        target.setMonth(0, 1 + ((4 - target.getDay()) + 7) % 7);
      }
      computedWeek = 1 + Math.ceil((firstThursday - target.valueOf()) / 604800000);
      computedYear = new Date(firstThursday).getFullYear();
    }
  }

  const match = cicloData?.codigo?.match(/Semana\s*#?\s*(\d+)/i) || cicloData?.codigo?.match(/(\d+)/);
  const numSemana = cicloData?.numeroSemana || cicloData?.semana || (match ? parseInt(match[1]) : 0) || computedWeek || cicloData?.id || 0;
  const fechaIniStr = cicloData?.fechaInicio ? new Date(cicloData.fechaInicio).toLocaleDateString('es-VE') : '';
  const fechaFinStr = cicloData?.fechaFin ? new Date(cicloData.fechaFin).toLocaleDateString('es-VE') : '';
  const fmtDiaMes = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit' });
  };
  const fechaIniCorta = fmtDiaMes(cicloData?.fechaInicio);
  const fechaFinCorta = fmtDiaMes(cicloData?.fechaFin);
  
  const rawCode = (cicloData?.codigo || '').trim();
  const esCodigoInvalido = !rawCode || rawCode.includes('# ()') || rawCode.endsWith('()') || !/\d+/.test(rawCode);
  const nombreSemana = esCodigoInvalido ? `Semana #${numSemana}` : rawCode.split('(')[0].trim();

  const textoCiclo = (cicloData?.id || numSemana > 0)
    ? `${nombreSemana}${fechaIniStr ? ` (${fechaIniStr} al ${fechaFinStr})` : ''}`
    : 'No hay semana activa';

  const userInitials = (user?.nombreCompleto || user?.username || 'AD')
    .split(' ')
    .slice(0, 2)
    .map(w => w[0])
    .join('')
    .toUpperCase();

  const nombreEmpresaHeader = (empresaConfig?.nombre || empresaConfig?.nombreEmpresa || '').trim();
  const puedeVerSemanas = isAdmin() || hasPermission('CICLOS_VER');

  return (
    <header className="top-nav tzl-header-carbono">
      {/* Acento superior fino de marca TrazaLac 3C (Esmeralda -> Dorado) */}
      <div className="tzl-header-accent-line" aria-hidden="true" />

      <div className="nav-left" style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
        <button
          className="mobile-menu-toggle"
          id="btnToggleMobileSidebar"
          onClick={onToggleSidebar}
          aria-label="Abrir Menú"
          title="Menú"
          style={{ cursor: 'pointer' }}
        >
          <i className="fa-solid fa-bars"></i>
        </button>

        {/* Marca: Logo de la empresa en tarjeta blanca nítida + Nombre de la empresa arriba + TrazaLac debajo */}
        <div
          className="brand-logo"
          onClick={() => navigate('/dashboard')}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') navigate('/dashboard');
          }}
          title={nombreEmpresaHeader ? `${nombreEmpresaHeader} — TrazaLac` : 'TrazaLac — Gestión Láctea'}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            minWidth: 0,
            cursor: 'pointer',
          }}
        >
          {empresaConfig?.logoUrl ? (
            <div className="tzl-header-company-logo-box">
              <img
                src={empresaConfig.logoUrl}
                alt={nombreEmpresaHeader || 'Logo Empresa'}
                style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
              />
            </div>
          ) : (
            <div className="tzl-header-trazalac-logo-box">
              <img
                src="/favicon.png"
                alt="TrazaLac"
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', borderRadius: '8px' }}
              />
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
            <span
              className="brand-title tzl-header-company-title"
              title={nombreEmpresaHeader || 'TrazaLac'}
            >
              {nombreEmpresaHeader || 'TrazaLac'}
            </span>
            <span className="tzl-header-brand-sub">
              <span className="tzl-header-brand-dot" aria-hidden="true" />
              {nombreEmpresaHeader ? (
                <>
                  <span className="tzl-header-brand-name">TrazaLac</span>
                  <span className="tzl-header-brand-sep">·</span>
                  <span>Gestión Láctea</span>
                </>
              ) : (
                <span>Gestión y Trazabilidad Láctea</span>
              )}
            </span>
          </div>
        </div>
      </div>

      <div className="nav-center">
        {/* CÁPSULA UNIFICADA DE ESTADO: TASA BCV (DORADO) + SEMANA ACTIVA (ESMERALDA) */}
        <div className="tzl-header-status-pill">
          {puedeVerYGestionarBcv && (
            <>
              <div
                id="bcvWidget"
                className="tzl-header-status-segment"
                title="Clic para consultar y sincronizar tasa oficial BCV en vivo"
                onClick={handleSyncBcv}
              >
                <span className="tzl-header-chip-icon is-gold">
                  <i className={`fa-solid ${sincronizandoBcv ? 'fa-spinner fa-spin' : 'fa-dollar-sign'}`}></i>
                </span>
                <span className="tzl-header-status-lbl">BCV</span>
                <span id="bcvHoyTexto" className="tzl-header-bcv-val">
                  {loadingBcv || sincronizandoBcv
                    ? '...'
                    : tasa > 0
                      ? `Bs. ${tasa.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
                      : 'Por definir'}
                </span>
                <button
                  type="button"
                  id="btnSyncBcvApi"
                  className="tzl-header-sync-btn"
                  title="Sincronizar tasa en vivo desde BCV"
                  disabled={sincronizandoBcv}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSyncBcv();
                  }}
                >
                  <i className={`fa-solid fa-arrows-rotate ${loadingBcv || sincronizandoBcv ? 'fa-spin' : ''}`}></i>
                </button>
              </div>

              <div className="tzl-header-pill-divider" />
            </>
          )}

          <div
            id="cicloWidget"
            className={`tzl-header-status-segment ${puedeVerSemanas ? 'is-clickable' : ''}`}
            title={puedeVerSemanas ? `${textoCiclo} — Clic para abrir Semanas Operativas` : textoCiclo}
            onClick={() => {
              if (puedeVerSemanas) navigate('/semanas');
            }}
          >
            <span className="tzl-header-chip-icon is-emerald">
              <i className="fa-regular fa-calendar-check"></i>
            </span>
            <span id="cicloActivoTexto" className="tzl-header-ciclo-wrap">
              {loadingCiclo ? (
                'Cargando...'
              ) : (
                <>
                  <strong className="ciclo-semana-title tzl-header-semana-val">{nombreSemana}</strong>
                  {fechaIniCorta && (
                    <span className="ciclo-fechas-rango hidden lg:inline tzl-header-semana-range">
                      {fechaIniCorta} – {fechaFinCorta}
                    </span>
                  )}
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      <div className="nav-right" style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
        {/* ACCIONES UNIFORMES (34x34 CARBONO TRANSLÚCIDO) */}
        <button
          type="button"
          onClick={toggleTheme}
          className="tzl-header-icon-btn"
          title={theme === 'light' ? 'Cambiar a Modo Oscuro' : 'Cambiar a Modo Claro'}
          aria-label={theme === 'light' ? 'Cambiar a Modo Oscuro' : 'Cambiar a Modo Claro'}
        >
          <i
            className={`fa-solid ${theme === 'light' ? 'fa-moon' : 'fa-sun'}`}
            style={{ color: theme === 'light' ? '#38bdf8' : '#fbbf24' }}
          ></i>
        </button>

        {mostrarQrApp && (
          <>
            <button
              type="button"
              onClick={() => setModalQrApp(true)}
              className="tzl-header-icon-btn is-emerald"
              title="QR para descargar App Móvil"
              aria-label="QR para descargar App Móvil"
            >
              <i className="fa-solid fa-qrcode"></i>
            </button>
            <QrDescargaAppModal open={modalQrApp} onClose={() => setModalQrApp(false)} />
          </>
        )}

        {/* CAMPANA DE NOTIFICACIONES MODERNA */}
        <NotificacionesPopover enabled={!!user} />

        <div className="tzl-header-vdivider" />

        {/* PERFIL USUARIO EN PILL CARBONO + BOTÓN SALIR */}
        <div id="userProfileWidget" className="header-user-widget tzl-header-user-wrap">
          <div
            onClick={() => navigate('/mi-cuenta')}
            title="Ir a Mi Cuenta (Perfil, Datos Bancarios y Sesión)"
            className="header-user-trigger tzl-header-user-pill"
          >
            <div className="header-user-avatar-wrap" style={{ position: 'relative' }}>
              <div id="userAvatar" className="tzl-header-avatar">
                {user?.fotoUrl ? (
                  <img
                    src={user.fotoUrl}
                    alt={user.nombreCompleto}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  userInitials || 'AD'
                )}
              </div>
              <span className="tzl-header-avatar-status" title="Sesión Activa" />
            </div>

            <div className="header-user-info" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', minWidth: 0 }}>
              <span
                id="userNameLabel"
                className="header-user-name tzl-header-user-name"
                title={user?.nombreCompleto || user?.username || 'Usuario'}
              >
                {user?.nombreCompleto || user?.username || 'Administrador'}
              </span>
              <span id="userRoleBadge" className="tzl-header-user-role">
                {rolVisible}
              </span>
            </div>
          </div>

          <button
            type="button"
            id="btnLogout"
            className="header-user-logout tzl-header-logout-btn"
            title="Cerrar Sesión"
            aria-label="Cerrar Sesión"
            onClick={(e) => {
              e.stopPropagation();
              logout();
            }}
          >
            <i className="fa-solid fa-arrow-right-from-bracket"></i>
          </button>
        </div>
      </div>
    </header>
  );
};

export default Header;
