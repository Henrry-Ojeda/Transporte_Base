import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notificacionesApi, type NotificacionMovil } from '@/api/notificaciones.api';

interface NotificacionEnriquecida extends NotificacionMovil {
  keyId: string;
}

type FiltroNotif = 'TODAS' | 'SIN_LEER' | 'TICKETS' | 'OPERACION';

interface Props {
  enabled: boolean;
}

interface EstiloTipoNotif {
  icon: string;
  bgLight: string;
  colorLight: string;
  bgDark: string;
  colorDark: string;
  categoria: 'TICKETS' | 'OPERACION';
  etiqueta: string;
  rutaBase: string;
  accionTexto: string;
}

const limpiarTitulo = (raw?: string): string => {
  if (!raw) return 'Notificación del sistema';
  return raw
    .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/gu, '')
    .trim() || raw.trim();
};

const obtenerEstiloTipo = (n: NotificacionMovil): EstiloTipoNotif => {
  const tipo = String(n.tipo || '').toUpperCase();
  const texto = `${n.titulo || ''} ${n.mensaje || ''}`.toUpperCase();

  if (tipo === 'FINCA_AGREGADA' || texto.includes('FINCA EN TICKET')) {
    return {
      icon: 'fa-solid fa-droplet',
      bgLight: 'rgba(16, 185, 129, 0.14)',
      colorLight: '#059669',
      bgDark: 'rgba(16, 185, 129, 0.18)',
      colorDark: '#34d399',
      categoria: 'TICKETS',
      etiqueta: 'Recolección',
      rutaBase: '/rutas',
      accionTexto: 'Ver ticket',
    };
  }

  if (tipo === 'TICKET_CREADO' || texto.includes('NUEVO TICKET')) {
    return {
      icon: 'fa-solid fa-ticket',
      bgLight: 'rgba(14, 165, 233, 0.14)',
      colorLight: '#0284c7',
      bgDark: 'rgba(56, 189, 248, 0.18)',
      colorDark: '#38bdf8',
      categoria: 'TICKETS',
      etiqueta: 'Nuevo Ticket',
      rutaBase: '/rutas',
      accionTexto: 'Abrir ticket',
    };
  }

  if (tipo === 'ENVIADO_RECEPTORIA' || texto.includes('ENVIADO A RECEPTOR')) {
    return {
      icon: 'fa-solid fa-industry',
      bgLight: 'rgba(217, 119, 6, 0.15)',
      colorLight: '#b45309',
      bgDark: 'rgba(251, 191, 36, 0.18)',
      colorDark: '#fbbf24',
      categoria: 'OPERACION',
      etiqueta: 'Receptoría',
      rutaBase: '/receptoria',
      accionTexto: 'Ir a Receptoría',
    };
  }

  if (tipo === 'TICKET_FINALIZADO' || texto.includes('FINALIZADO') || texto.includes('ENTREGA FINALIZADA')) {
    return {
      icon: 'fa-solid fa-circle-check',
      bgLight: 'rgba(16, 185, 129, 0.15)',
      colorLight: '#047857',
      bgDark: 'rgba(52, 211, 153, 0.18)',
      colorDark: '#34d399',
      categoria: 'OPERACION',
      etiqueta: 'Finalizado',
      rutaBase: '/receptoria',
      accionTexto: 'Ver cierre',
    };
  }

  if (tipo === 'TICKET_DEVUELTO') {
    return {
      icon: 'fa-solid fa-rotate-left',
      bgLight: 'rgba(234, 88, 12, 0.15)',
      colorLight: '#c2410c',
      bgDark: 'rgba(251, 146, 60, 0.18)',
      colorDark: '#fb923c',
      categoria: 'TICKETS',
      etiqueta: 'Devuelto',
      rutaBase: '/rutas',
      accionTexto: 'Revisar ticket',
    };
  }

  if (tipo.includes('OCR_RECIBO')) {
    return {
      icon: 'fa-solid fa-wand-magic-sparkles',
      bgLight: 'rgba(220, 38, 38, 0.14)',
      colorLight: '#dc2626',
      bgDark: 'rgba(248, 113, 113, 0.18)',
      colorDark: '#fca5a5',
      categoria: 'OPERACION',
      etiqueta: 'Alerta IA',
      rutaBase: tipo.includes('COMPANIA') ? '/receptoria' : '/rutas',
      accionTexto: 'Validar recibo',
    };
  }

  if (tipo === 'SALIDA_COMPANIA' || texto.includes('COMPAÑ') || texto.includes('DESPACHO')) {
    return {
      icon: 'fa-solid fa-truck-fast',
      bgLight: 'rgba(124, 58, 237, 0.14)',
      colorLight: '#7c3aed',
      bgDark: 'rgba(167, 139, 250, 0.18)',
      colorDark: '#c4b5fd',
      categoria: 'OPERACION',
      etiqueta: 'Despacho',
      rutaBase: '/receptoria',
      accionTexto: 'Ir a Receptoría',
    };
  }

  if (tipo === 'RUTA_ASIGNADA' || texto.includes('RUTA') || texto.includes('RECORRIDO')) {
    return {
      icon: 'fa-solid fa-route',
      bgLight: 'rgba(79, 70, 229, 0.14)',
      colorLight: '#4f46e5',
      bgDark: 'rgba(129, 140, 248, 0.18)',
      colorDark: '#a5b4fc',
      categoria: 'OPERACION',
      etiqueta: 'Logística',
      rutaBase: '/rutas',
      accionTexto: 'Ver ruta',
    };
  }

  if (
    tipo === 'RECOLECCION_RESETEADA' ||
    texto.includes('DEVUELT') ||
    texto.includes('SOLICITUD') ||
    texto.includes('PENDIENTE')
  ) {
    return {
      icon: 'fa-solid fa-triangle-exclamation',
      bgLight: 'rgba(245, 158, 11, 0.15)',
      colorLight: '#d97706',
      bgDark: 'rgba(251, 191, 36, 0.18)',
      colorDark: '#fbbf24',
      categoria: 'OPERACION',
      etiqueta: 'Alerta',
      rutaBase: texto.includes('SOLICITUD') ? '/logistica' : '/rutas',
      accionTexto: texto.includes('SOLICITUD') ? 'Revisar solicitud' : 'Revisar ticket',
    };
  }

  if (tipo.includes('AVERIA') || tipo.includes('MANTEN') || tipo.includes('INCIDENTE') || texto.includes('TALLER')) {
    return {
      icon: 'fa-solid fa-wrench',
      bgLight: 'rgba(239, 68, 68, 0.14)',
      colorLight: '#dc2626',
      bgDark: 'rgba(248, 113, 113, 0.18)',
      colorDark: '#fca5a5',
      categoria: 'OPERACION',
      etiqueta: 'Taller',
      rutaBase: '/mantenimiento',
      accionTexto: 'Ver taller',
    };
  }

  return {
    icon: 'fa-solid fa-bell',
    bgLight: 'rgba(59, 130, 246, 0.13)',
    colorLight: '#2563eb',
    bgDark: 'rgba(96, 165, 250, 0.18)',
    colorDark: '#93c5fd',
    categoria: 'OPERACION',
    etiqueta: 'Sistema',
    rutaBase: '/rutas',
    accionTexto: 'Ver detalle',
  };
};

const parseFechaSegura = (iso?: string): Date | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
};

const formatearTiempoRelativo = (iso?: string): { corto: string; completo: string } => {
  const d = parseFechaSegura(iso);
  if (!d) return { corto: '', completo: '' };
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  const horaStr = d.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true });
  const fechaCorta = d.toLocaleDateString('es-VE', { day: '2-digit', month: 'short' });
  const completo = `${d.toLocaleDateString('es-VE')} · ${horaStr}`;

  if (diffSec < 60) return { corto: 'Ahora', completo };
  if (diffSec < 3600) return { corto: `Hace ${Math.floor(diffSec / 60)} min`, completo };
  if (diffSec < 86400) return { corto: `Hace ${Math.floor(diffSec / 3600)} h · ${horaStr}`, completo };
  return { corto: `${fechaCorta} · ${horaStr}`, completo };
};

const obtenerGrupoFecha = (iso?: string): 'Hoy' | 'Ayer' | 'Anteriores' => {
  const d = parseFechaSegura(iso);
  if (!d) return 'Anteriores';
  const hoy = new Date();
  const inicioHoy = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()).getTime();
  const inicioAyer = inicioHoy - 86400000;
  const t = d.getTime();
  if (t >= inicioHoy) return 'Hoy';
  if (t >= inicioAyer) return 'Ayer';
  return 'Anteriores';
};

export const NotificacionesPopover: React.FC<Props> = ({ enabled }) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const panelId = useId();

  const [open, setOpen] = useState(false);
  const [filtro, setFiltro] = useState<FiltroNotif>('TODAS');
  const [marcandoTodas, setMarcandoTodas] = useState(false);
  const [limiteVisible, setLimiteVisible] = useState(20);
  const containerRef = useRef<HTMLDivElement>(null);

  const {
    data: serverNotificaciones = [],
    isFetching,
    refetch,
  } = useQuery<NotificacionMovil[]>({
    queryKey: ['mis-notificaciones'],
    queryFn: () => notificacionesApi.getMisNotificaciones(50),
    enabled,
    refetchInterval: 15000,
  });

  // Escuchar sincronización entre pestañas
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'transporte_evento_finca_movil' || e.key === 'transporte_notif_leidas_ids') {
        queryClient.invalidateQueries({ queryKey: ['mis-notificaciones'] });
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [queryClient]);

  // Cierre al hacer clic fuera o presionar Escape
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const notificaciones = useMemo<NotificacionEnriquecida[]>(() => {
    const mapa = new Map<string, NotificacionEnriquecida>();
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

  const unreadCount = useMemo(
    () => notificaciones.filter((n) => !n.leido).length,
    [notificaciones]
  );

  const notificacionesFiltradas = useMemo(() => {
    return notificaciones.filter((n) => {
      if (filtro === 'SIN_LEER') return !n.leido;
      if (filtro === 'TICKETS') return obtenerEstiloTipo(n).categoria === 'TICKETS';
      if (filtro === 'OPERACION') return obtenerEstiloTipo(n).categoria === 'OPERACION';
      return true;
    });
  }, [notificaciones, filtro]);

  const visibles = useMemo(
    () => notificacionesFiltradas.slice(0, limiteVisible),
    [notificacionesFiltradas, limiteVisible]
  );

  const grupos = useMemo(() => {
    const orden: Array<'Hoy' | 'Ayer' | 'Anteriores'> = ['Hoy', 'Ayer', 'Anteriores'];
    const map = new Map<'Hoy' | 'Ayer' | 'Anteriores', NotificacionEnriquecida[]>();
    visibles.forEach((n) => {
      const g = obtenerGrupoFecha(n.createdAt);
      const arr = map.get(g) || [];
      arr.push(n);
      map.set(g, arr);
    });
    return orden
      .filter((k) => (map.get(k)?.length || 0) > 0)
      .map((label) => ({ label, items: map.get(label)! }));
  }, [visibles]);

  const handleMarcarTodasLeidas = async () => {
    if (marcandoTodas || unreadCount === 0) return;
    setMarcandoTodas(true);
    // Actualización optimista inmediata
    queryClient.setQueryData<NotificacionMovil[]>(['mis-notificaciones'], (old) =>
      Array.isArray(old) ? old.map((x) => ({ ...x, leido: true })) : old
    );
    try {
      await notificacionesApi.marcarTodasLeidas();
    } catch {
      /* tolerante */
    } finally {
      setMarcandoTodas(false);
      queryClient.invalidateQueries({ queryKey: ['mis-notificaciones'] });
    }
  };

  const handleMarcarUnaLeida = async (e: React.MouseEvent, notif: NotificacionEnriquecida) => {
    e.stopPropagation();
    if (notif.leido) return;
    queryClient.setQueryData<NotificacionMovil[]>(['mis-notificaciones'], (old) =>
      Array.isArray(old) ? old.map((x) => (x.id === notif.id ? { ...x, leido: true } : x)) : old
    );
    try {
      if (typeof notif.id === 'number' && notif.id > 0) {
        await notificacionesApi.marcarLeida(notif.id);
      }
    } catch {
      /* tolerante */
    } finally {
      queryClient.invalidateQueries({ queryKey: ['mis-notificaciones'] });
    }
  };

  const handleAbrirNotificacion = async (notif: NotificacionEnriquecida) => {
    if (!notif.leido) {
      queryClient.setQueryData<NotificacionMovil[]>(['mis-notificaciones'], (old) =>
        Array.isArray(old) ? old.map((x) => (x.id === notif.id ? { ...x, leido: true } : x)) : old
      );
      try {
        if (typeof notif.id === 'number' && notif.id > 0) {
          await notificacionesApi.marcarLeida(notif.id);
        }
      } catch {
        /* tolerante */
      }
      queryClient.invalidateQueries({ queryKey: ['mis-notificaciones'] });
    }

    setOpen(false);

    const estilo = obtenerEstiloTipo(notif);
    const matchTicket = (notif.titulo || notif.mensaje || '').match(/Ticket\s*#?(\d+)/i);
    const ticketId = notif.referenciaId || (matchTicket ? matchTicket[1] : undefined);

    let fechaTarget = '';
    if (notif.fechaOperativa) {
      fechaTarget = String(notif.fechaOperativa).split('T')[0];
    } else if (notif.createdAt) {
      fechaTarget = String(notif.createdAt).split('T')[0];
    }

    const params = new URLSearchParams();
    if (fechaTarget) params.set('fecha', fechaTarget);
    if (ticketId && estilo.rutaBase === '/rutas') params.set('ticket', String(ticketId));

    const qs = params.toString();
    navigate(qs ? `${estilo.rutaBase}?${qs}` : estilo.rutaBase);
  };

  const countTickets = useMemo(
    () => notificaciones.filter((n) => obtenerEstiloTipo(n).categoria === 'TICKETS').length,
    [notificaciones]
  );
  const countOperacion = useMemo(
    () => notificaciones.filter((n) => obtenerEstiloTipo(n).categoria === 'OPERACION').length,
    [notificaciones]
  );

  return (
    <div style={{ position: 'relative' }} ref={containerRef}>
      <button
        type="button"
        id="btnNotificationBell"
        aria-label={unreadCount > 0 ? `Notificaciones (${unreadCount} sin leer)` : 'Notificaciones'}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next) setLimiteVisible(20);
            return next;
          });
        }}
        className={`tzl-notif-bell ${open ? 'is-open' : ''} ${unreadCount > 0 ? 'has-unread' : ''}`}
      >
        <i className={`fa-solid fa-bell ${unreadCount > 0 && !open ? 'fa-shake' : ''}`} style={{ fontSize: '14px' }}></i>
        {unreadCount > 0 && (
          <span className="tzl-notif-badge">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <section
          id={panelId}
          aria-label="Panel de notificaciones"
          className="tzl-notif-panel"
        >
          {/* Cabecera */}
          <header className="tzl-notif-header">
            <div className="tzl-notif-header-title">
              <span className="tzl-notif-header-icon">
                <i className="fa-solid fa-bell"></i>
              </span>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                  <h2 className="tzl-notif-h2">Notificaciones</h2>
                  {unreadCount > 0 ? (
                    <span className="tzl-notif-pill-unread">{unreadCount} sin leer</span>
                  ) : (
                    <span className="tzl-notif-pill-ok">Al día</span>
                  )}
                </div>
                <p className="tzl-notif-sub">Actividad en vivo de rutas, tickets y planta</p>
              </div>
            </div>

            <div className="tzl-notif-header-actions">
              <button
                type="button"
                className="tzl-notif-icon-btn"
                onClick={() => refetch()}
                disabled={isFetching}
                aria-label="Actualizar notificaciones"
                title="Actualizar"
              >
                <i className={`fa-solid fa-arrows-rotate ${isFetching ? 'fa-spin' : ''}`}></i>
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  className="tzl-notif-mark-all"
                  onClick={handleMarcarTodasLeidas}
                  disabled={marcandoTodas}
                  title="Marcar todas como leídas"
                >
                  <i className="fa-solid fa-check-double"></i>
                  <span>Leídas</span>
                </button>
              )}
            </div>
          </header>

          {/* Barra de filtros compactos */}
          <div className="tzl-notif-filters" role="tablist" aria-label="Filtrar notificaciones">
            {(
              [
                { key: 'TODAS', label: 'Todas', count: notificaciones.length },
                { key: 'SIN_LEER', label: 'Sin leer', count: unreadCount },
                { key: 'TICKETS', label: 'Tickets', count: countTickets },
                { key: 'OPERACION', label: 'Rutas y Planta', count: countOperacion },
              ] as const
            ).map((tab) => {
              const active = filtro === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setFiltro(tab.key);
                    setLimiteVisible(20);
                  }}
                  className={`tzl-notif-filter-btn ${active ? 'is-active' : ''}`}
                >
                  <span>{tab.label}</span>
                  {tab.count > 0 && <span className="tzl-notif-filter-count">{tab.count}</span>}
                </button>
              );
            })}
          </div>

          {/* Lista scrollable con grupos por fecha */}
          <div className="tzl-notif-list">
            {grupos.length === 0 ? (
              <div className="tzl-notif-empty">
                <div className="tzl-notif-empty-icon">
                  <i className={filtro === 'SIN_LEER' ? 'fa-solid fa-circle-check' : 'fa-regular fa-bell-slash'}></i>
                </div>
                <div className="tzl-notif-empty-title">
                  {filtro === 'SIN_LEER' ? '¡Todo leído!' : 'Sin notificaciones'}
                </div>
                <p className="tzl-notif-empty-desc">
                  {filtro === 'SIN_LEER'
                    ? 'No tienes alertas pendientes por revisar.'
                    : 'Cuando los choferes o planta registren actividad aparecerá aquí.'}
                </p>
              </div>
            ) : (
              grupos.map((grupo) => (
                <div key={grupo.label}>
                  <div className="tzl-notif-group-label">{grupo.label}</div>
                  {grupo.items.map((n) => {
                    const estilo = obtenerEstiloTipo(n);
                    const tiempo = formatearTiempoRelativo(n.createdAt);
                    const tituloLimpio = limpiarTitulo(n.titulo);
                    const matchTicket = `${n.titulo || ''} ${n.mensaje || ''}`.match(/Ticket\s*#?(\d+)/i);
                    const ticketNum = n.referenciaId || (matchTicket ? matchTicket[1] : null);

                    return (
                      <div
                        key={n.keyId}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleAbrirNotificacion(n)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleAbrirNotificacion(n);
                          }
                        }}
                        className={`tzl-notif-item ${n.leido ? 'is-read' : 'is-unread'}`}
                      >
                        {!n.leido && <span className="tzl-notif-unread-dot" aria-hidden="true" />}

                        <div
                          className="tzl-notif-item-icon"
                          style={
                            {
                              '--ni-bg-l': estilo.bgLight,
                              '--ni-fg-l': estilo.colorLight,
                              '--ni-bg-d': estilo.bgDark,
                              '--ni-fg-d': estilo.colorDark,
                            } as React.CSSProperties
                          }
                        >
                          <i className={estilo.icon}></i>
                        </div>

                        <div className="tzl-notif-item-body">
                          <div className="tzl-notif-item-top">
                            <span className="tzl-notif-item-title">{tituloLimpio}</span>
                            <time
                              className="tzl-notif-item-time"
                              dateTime={n.createdAt}
                              title={tiempo.completo}
                            >
                              {tiempo.corto}
                            </time>
                          </div>

                          <p className="tzl-notif-item-msg">{n.mensaje}</p>

                          <div className="tzl-notif-item-meta">
                            <span className="tzl-notif-item-tag">{estilo.etiqueta}</span>
                            <span className="tzl-notif-item-cta">
                              {ticketNum && estilo.rutaBase === '/rutas'
                                ? `${estilo.accionTexto} #${ticketNum}`
                                : estilo.accionTexto}
                              <i className="fa-solid fa-chevron-right"></i>
                            </span>
                          </div>
                        </div>

                        {!n.leido && (
                          <button
                            type="button"
                            className="tzl-notif-item-read-btn"
                            onClick={(e) => handleMarcarUnaLeida(e, n)}
                            aria-label="Marcar como leída"
                            title="Marcar como leída"
                          >
                            <i className="fa-solid fa-check"></i>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          {/* Pie de panel */}
          {notificacionesFiltradas.length > 0 && (
            <footer className="tzl-notif-footer">
              <span className="tzl-notif-footer-count">
                Mostrando {visibles.length} de {notificacionesFiltradas.length}
              </span>
              {visibles.length < notificacionesFiltradas.length ? (
                <button
                  type="button"
                  className="tzl-notif-load-more"
                  onClick={() => setLimiteVisible((v) => v + 20)}
                >
                  Cargar más
                </button>
              ) : (
                <button
                  type="button"
                  className="tzl-notif-load-more"
                  onClick={() => {
                    setOpen(false);
                    navigate('/rutas');
                  }}
                >
                  Ir a Recolección
                </button>
              )}
            </footer>
          )}
        </section>
      )}
    </div>
  );
};
