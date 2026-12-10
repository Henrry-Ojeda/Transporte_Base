import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/stores/authStore';
import { useThemeStore } from '@/stores/themeStore';
import apiClient from '@/api/client';
import { bcvApi } from '@/api/bcv.api';
import { notificacionesApi, type NotificacionMovil } from '@/api/notificaciones.api';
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
    if (empresaConfig?.nombre || empresaConfig?.logoUrl) {
      updateAppIcon(empresaConfig.logoUrl, empresaConfig.nombre || 'Sistema de Transporte');
    }
  }, [empresaConfig?.logoUrl, empresaConfig?.nombre]);

  // Notificaciones en Vivo del Sistema
  const [openNotif, setOpenNotif] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  // Cerrar panel de notificaciones al hacer clic fuera
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setOpenNotif(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Escuchar eventos de sincronización entre pestañas / ventanas
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'transporte_evento_finca_movil' || e.key === 'transporte_notif_leidas_ids') {
        queryClient.invalidateQueries({ queryKey: ['mis-notificaciones'] });
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [queryClient]);

  // 1. Única Fuente de Verdad: Backend BD (sincronizado 100% entre Web, PWA y App Expo)
  const { data: serverNotificaciones = [] } = useQuery<NotificacionMovil[]>({
    queryKey: ['mis-notificaciones'],
    queryFn: () => notificacionesApi.getMisNotificaciones(30),
    enabled: !!user,
    refetchInterval: 15000,
  });

  // Consolidación deduplicada estricta desde BD (sin duplicados locales ni paradas sintéticas en localStorage)
  const notificaciones = useMemo(() => {
    const mapa = new Map<string, NotificacionMovil & { keyId: string }>();

    serverNotificaciones.forEach((n) => {
      const firma = `${n.tipo || ''}|${n.referenciaId || 0}|${(n.titulo || '').trim()}|${(n.mensaje || '').trim()}`;
      const existing = mapa.get(firma);
      if (!existing) {
        mapa.set(firma, { ...n, keyId: `srv_${n.id}` });
      } else if (n.leido) {
        existing.leido = true;
      }
    });

    return Array.from(mapa.values()).sort((a, b) => {
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeB - timeA;
    });
  }, [serverNotificaciones]);

  const unreadCount = notificaciones.filter((n) => !n.leido).length;

  const handleMarcarTodasLeidas = async () => {
    try {
      await notificacionesApi.marcarTodasLeidas();
    } catch { /* tolerante */ }
    queryClient.invalidateQueries({ queryKey: ['mis-notificaciones'] });
  };

  const handleIrARecoleccion = async (notif: NotificacionMovil & { keyId?: string }) => {
    try {
      if (typeof notif.id === 'number' && notif.id > 0) {
        await notificacionesApi.marcarLeida(notif.id);
      }
    } catch { /* tolerante */ }

    queryClient.invalidateQueries({ queryKey: ['mis-notificaciones'] });

    setOpenNotif(false);

    // Extraer número de ticket
    const matchTicket = (notif.titulo || notif.mensaje || '').match(/Ticket\s*#?(\d+)/i);
    const ticketId = notif.referenciaId || (matchTicket ? matchTicket[1] : undefined);

    // Extraer fecha operativa del ticket
    let fechaTarget = '';
    if (notif.fechaOperativa) {
      fechaTarget = String(notif.fechaOperativa).split('T')[0];
    } else if (notif.createdAt) {
      fechaTarget = String(notif.createdAt).split('T')[0];
    }

    const params = new URLSearchParams();
    if (fechaTarget) params.set('fecha', fechaTarget);
    if (ticketId) params.set('ticket', String(ticketId));

    navigate(`/rutas?${params.toString()}`);
  };

  const calcularTiempo = (fechaIso?: string) => {
    if (!fechaIso) return '';
    const diff = (Date.now() - new Date(fechaIso).getTime()) / 1000;
    if (diff < 60) return 'Hace un momento';
    if (diff < 3600) return `Hace ${Math.floor(diff / 60)} min`;
    if (diff < 86400) return `Hace ${Math.floor(diff / 3600)} h`;
    return new Date(fechaIso).toLocaleDateString('es-VE');
  };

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

  return (
    <header className="top-nav">
      <div className="nav-left" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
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
        <div className="brand-logo" style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
          {empresaConfig?.logoUrl ? (
            <img
              src={empresaConfig.logoUrl}
              alt="Logo"
              style={{ maxHeight: '26px', maxWidth: '36px', objectFit: 'contain', borderRadius: '4px', flexShrink: 0 }}
            />
          ) : (
            <i className="fa-solid fa-cow brand-icon"></i>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1px', minWidth: 0 }}>
            <span className="brand-title" style={{ lineHeight: 1.05, fontSize: '14px', letterSpacing: '-0.2px' }}>
              RUTAS DE LECHE
            </span>
            {(empresaConfig?.nombre || empresaConfig?.nombreEmpresa) && (
              <span
                style={{
                  fontSize: '9.5px',
                  fontWeight: 700,
                  color: 'var(--t-muted)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.35px',
                  lineHeight: 1.1,
                  maxWidth: '185px',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
                title={empresaConfig?.nombre || empresaConfig?.nombreEmpresa}
              >
                {empresaConfig?.nombre || empresaConfig?.nombreEmpresa}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="nav-center">
        {/* BARRA UNIFICADA DE ESTADO: TASA BCV + SEMANA ACTIVA (LIMPIA Y COMPACTA) */}
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '12px',
            height: '36px',
            padding: '0 12px',
            borderRadius: '10px',
            background: 'var(--t-surface-solid)',
            border: '1px solid var(--t-border)',
            boxShadow: '0 1px 4px rgba(15, 23, 42, 0.04)',
            maxWidth: '100%',
          }}
        >
          {puedeVerYGestionarBcv && (
            <>
              <div
                id="bcvWidget"
                title="Clic para consultar y sincronizar tasa oficial BCV en vivo"
                onClick={handleSyncBcv}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <span
                  style={{
                    width: '20px',
                    height: '20px',
                    borderRadius: '6px',
                    background: 'rgba(234, 88, 12, 0.1)',
                    color: '#ea580c',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '11px',
                    fontWeight: 800,
                  }}
                >
                  <i className={`fa-solid ${sincronizandoBcv ? 'fa-spinner fa-spin' : 'fa-dollar-sign'}`}></i>
                </span>
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--t-muted)' }}>BCV</span>
                <span
                  id="bcvHoyTexto"
                  style={{ fontSize: '12.5px', fontWeight: 800, color: '#c2410c', letterSpacing: '-0.2px' }}
                >
                  {loadingBcv || sincronizandoBcv
                    ? '...'
                    : tasa > 0
                      ? `Bs. ${tasa.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
                      : 'Por definir'}
                </span>
                <button
                  type="button"
                  id="btnSyncBcvApi"
                  title="Sincronizar tasa en vivo desde BCV"
                  disabled={sincronizandoBcv}
                  style={{
                    color: '#10b981',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    padding: '2px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    fontSize: '12px',
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSyncBcv();
                  }}
                >
                  <i className={`fa-solid fa-arrows-rotate ${loadingBcv || sincronizandoBcv ? 'fa-spin' : ''}`}></i>
                </button>
              </div>

              <div style={{ width: '1px', height: '18px', background: 'var(--t-border)', flexShrink: 0 }} />
            </>
          )}

          <div
            id="cicloWidget"
            title={textoCiclo}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              whiteSpace: 'nowrap',
              minWidth: 0,
            }}
          >
            <i className="fa-regular fa-calendar-check" style={{ color: '#0284c7', fontSize: '13px' }}></i>
            <span id="cicloActivoTexto" style={{ fontSize: '12.5px', color: 'var(--t-text)', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              {loadingCiclo ? (
                'Cargando...'
              ) : (
                <>
                  <strong className="ciclo-semana-title" style={{ fontWeight: 800 }}>{nombreSemana}</strong>
                  {fechaIniCorta && (
                    <span className="ciclo-fechas-rango hidden lg:inline" style={{ color: 'var(--t-muted)', fontSize: '11.5px', fontWeight: 600 }}>
                      {fechaIniCorta} – {fechaFinCorta}
                    </span>
                  )}
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      <div className="nav-right" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        {/* ACCIONES COMPACTAS (ICONOS UNIFORMES 34x34) */}
        <button
          type="button"
          onClick={toggleTheme}
          title={theme === 'light' ? 'Cambiar a Modo Oscuro' : 'Cambiar a Modo Claro'}
          aria-label={theme === 'light' ? 'Cambiar a Modo Oscuro' : 'Cambiar a Modo Claro'}
          style={{
            width: '34px',
            height: '34px',
            background: 'var(--t-surface-solid)',
            border: '1px solid var(--t-border)',
            color: 'var(--t-muted)',
            borderRadius: '9px',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '14px',
            transition: 'all 0.15s ease',
          }}
        >
          <i className={`fa-solid ${theme === 'light' ? 'fa-moon' : 'fa-sun'}`} style={{ color: 'var(--t-accent)' }}></i>
        </button>

        {mostrarQrApp && (
          <>
            <button
              type="button"
              onClick={() => setModalQrApp(true)}
              title="QR para descargar App Móvil"
              aria-label="QR para descargar App Móvil"
              style={{
                width: '34px',
                height: '34px',
                background: 'var(--t-accent-soft)',
                border: '1px solid var(--t-border)',
                color: 'var(--t-accent-text)',
                borderRadius: '9px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '14px',
                transition: 'all 0.15s ease',
              }}
            >
              <i className="fa-solid fa-qrcode"></i>
            </button>
            <QrDescargaAppModal open={modalQrApp} onClose={() => setModalQrApp(false)} />
          </>
        )}

        {/* CAMPANA DE NOTIFICACIONES */}
        <div style={{ position: 'relative' }} ref={notifRef}>
          <button
            type="button"
            id="btnNotificationBell"
            onClick={() => setOpenNotif(!openNotif)}
            style={{
              position: 'relative',
              width: '34px',
              height: '34px',
              borderRadius: '9px',
              background: openNotif ? 'var(--t-accent-soft)' : 'var(--t-surface-solid)',
              border: `1px solid ${unreadCount > 0 ? 'var(--t-accent)' : 'var(--t-border)'}`,
              color: unreadCount > 0 ? 'var(--t-accent)' : 'var(--t-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'all 0.2s ease',
            }}
            title="Notificaciones del Sistema"
          >
            <i className={`fa-solid fa-bell ${unreadCount > 0 ? 'fa-shake' : ''}`} style={{ fontSize: '14px' }}></i>
            {unreadCount > 0 && (
              <span
                style={{
                  position: 'absolute',
                  top: '-2px',
                  right: '-2px',
                  background: '#ef4444',
                  color: '#ffffff',
                  fontSize: '10px',
                  fontWeight: 900,
                  minWidth: '18px',
                  height: '18px',
                  borderRadius: '999px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '0 4px',
                  border: '2px solid #ffffff',
                  boxShadow: '0 2px 6px rgba(239, 68, 68, 0.4)',
                }}
              >
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          {/* MENÚ DESPLEGABLE DE NOTIFICACIONES */}
          {openNotif && (
            <div
              style={{
                position: 'absolute',
                top: '46px',
                right: 0,
                width: '370px',
                maxWidth: '90vw',
                background: 'var(--t-surface-solid)',
                borderRadius: '14px',
                border: '1px solid var(--t-border)',
                boxShadow: '0 12px 32px rgba(15, 23, 42, 0.25)',
                zIndex: 1050,
                overflow: 'hidden',
              }}
            >
              {/* Cabecera del Panel */}
              <div
                style={{
                  padding: '12px 16px',
                  borderBottom: '1px solid var(--t-border)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  background: 'var(--t-table-head)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <i className="fa-solid fa-bell" style={{ color: 'var(--t-accent)' }}></i>
                  <span style={{ fontWeight: 800, fontSize: '13px', color: 'var(--t-text)' }}>
                    Notificaciones
                  </span>
                  {unreadCount > 0 && (
                    <span
                      style={{
                        background: '#dbeafe',
                        color: '#1d4ed8',
                        fontSize: '10.5px',
                        fontWeight: 800,
                        padding: '1px 7px',
                        borderRadius: '999px',
                      }}
                    >
                      {unreadCount} nuevas
                    </span>
                  )}
                </div>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarcarTodasLeidas}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#2563eb',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  >
                    Marcar todas leídas
                  </button>
                )}
              </div>

              {/* Lista de Notificaciones */}
              <div style={{ maxHeight: '350px', overflowY: 'auto' }}>
                {notificaciones.length === 0 ? (
                  <div style={{ padding: '32px 16px', textAlign: 'center', color: '#94a3b8' }}>
                    <i className="fa-regular fa-bell-slash" style={{ fontSize: '28px', marginBottom: '8px', display: 'block', color: '#cbd5e1' }}></i>
                    <span style={{ fontSize: '12.5px', fontWeight: 600 }}>No hay notificaciones</span>
                  </div>
                ) : (
                  notificaciones.slice(0, 15).map((n) => {
                    const esFinca = n.tipo === 'FINCA_AGREGADA';
                    const esRuta = n.tipo === 'RUTA_ASIGNADA';

                    return (
                      <div
                        key={(n as any).keyId || n.id}
                        style={{
                          padding: '12px 16px',
                          borderBottom: '1px solid #f1f5f9',
                          background: n.leido ? '#ffffff' : '#f0fdf4',
                          transition: 'background 0.2s',
                        }}
                      >
                        <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
                          <div
                            style={{
                              width: '32px',
                              height: '32px',
                              borderRadius: '8px',
                              background: esFinca ? '#dcfce7' : esRuta ? '#eff6ff' : '#faf5ff',
                              color: esFinca ? '#16a34a' : esRuta ? '#2563eb' : '#9333ea',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: '13px',
                              flexShrink: 0,
                              marginTop: '2px',
                            }}
                          >
                            <i className={esFinca ? 'fa-solid fa-cow' : esRuta ? 'fa-solid fa-truck' : 'fa-solid fa-building'}></i>
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '3px' }}>
                              <strong style={{ fontSize: '12.5px', color: '#0f172a' }}>{n.titulo}</strong>
                              <span style={{ fontSize: '10px', color: '#94a3b8', whiteSpace: 'nowrap', marginLeft: '6px' }}>
                                {calcularTiempo(n.createdAt)}
                              </span>
                            </div>
                            <p style={{ margin: 0, fontSize: '12px', color: '#475569', lineHeight: 1.35 }}>
                              {n.mensaje}
                            </p>

                            {/* BOTÓN IR A RECOLECCIÓN (SI ESTOY FUERA DE RECOLECCIÓN) */}
                            <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                onClick={() => handleIrARecoleccion(n)}
                                style={{
                                  background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
                                  color: '#ffffff',
                                  border: 'none',
                                  borderRadius: '6px',
                                  padding: '5px 12px',
                                  fontSize: '11px',
                                  fontWeight: 800,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  boxShadow: '0 2px 4px rgba(2, 132, 199, 0.25)',
                                }}
                              >
                                <span>Ir a Recolección</span>
                                <i className="fa-solid fa-arrow-right" style={{ fontSize: '9.5px' }}></i>
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        <div style={{ width: '1px', height: '22px', background: 'var(--t-border)', margin: '0 2px' }} />

        {/* PERFIL USUARIO COMPACTO Y LIMPIO */}
        <div
          id="userProfileWidget"
          className="header-user-widget"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '2px 0',
          }}
        >
          {/* Zona clickeable hacia Mi Cuenta */}
          <div
            onClick={() => navigate('/mi-cuenta')}
            title="Ir a Mi Cuenta (Perfil, Datos Bancarios y Sesión)"
            className="header-user-trigger"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              cursor: 'pointer',
              padding: '3px 6px',
              borderRadius: '10px',
              userSelect: 'none',
            }}
          >
            {/* Avatar compacto */}
            <div className="header-user-avatar-wrap" style={{ position: 'relative' }}>
              <div
                id="userAvatar"
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '50%',
                  background: 'linear-gradient(135deg, #0284c7 0%, #1d4ed8 100%)',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                }}
              >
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
              <span
                style={{
                  position: 'absolute',
                  bottom: '0px',
                  right: '0px',
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: '#10b981',
                  border: '1.5px solid var(--t-surface-solid)',
                }}
                title="Sesión Activa"
              />
            </div>

            {/* Nombre + Rol minimalista */}
            <div className="header-user-info" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', minWidth: 0 }}>
              <span
                id="userNameLabel"
                className="header-user-name"
                style={{
                  fontSize: '12.5px',
                  fontWeight: 700,
                  color: 'var(--t-text)',
                  maxWidth: '130px',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  lineHeight: 1.2,
                }}
                title={user?.nombreCompleto || user?.username || 'Usuario'}
              >
                {user?.nombreCompleto || user?.username || 'Administrador'}
              </span>
              <span
                id="userRoleBadge"
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  color: 'var(--t-accent)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.3px',
                  lineHeight: 1.15,
                }}
              >
                {rolVisible}
              </span>
            </div>
          </div>

          {/* Botón Salir / Logout */}
          <button
            type="button"
            id="btnLogout"
            className="header-user-logout"
            title="Cerrar Sesión"
            onClick={(e) => {
              e.stopPropagation();
              logout();
            }}
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '9px',
              background: 'transparent',
              color: '#ef4444',
              border: '1px solid var(--t-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              fontSize: '13px',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = '#ef4444';
              e.currentTarget.style.color = '#ffffff';
              e.currentTarget.style.borderColor = '#ef4444';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = '#ef4444';
              e.currentTarget.style.borderColor = 'var(--t-border)';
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
