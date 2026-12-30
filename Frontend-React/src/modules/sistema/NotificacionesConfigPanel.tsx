import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Swal from 'sweetalert2';
import { sistemaApi } from '@/api/sistema.api';

export interface RolNotifItem {
  id: number;
  codigo: string;
  nombre: string;
  esSoloPropios: boolean;
}

export interface ReglaEventoNotifItem {
  evento: string;
  nombre: string;
  descripcion: string;
  categoria: string;
  habilitado: boolean;
  campana: boolean;
  push: boolean;
  rolesIds: number[];
}

const EVENTO_VISUAL: Record<string, { icon: string; color: string; bg: string }> = {
  TICKET_CREADO: { icon: 'fa-solid fa-ticket', color: '#0ea5e9', bg: 'rgba(14, 165, 233, 0.14)' },
  FINCA_AGREGADA: { icon: 'fa-solid fa-droplet', color: '#10b981', bg: 'rgba(16, 185, 129, 0.14)' },
  ENVIADO_RECEPTORIA: { icon: 'fa-solid fa-industry', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.15)' },
  TICKET_DEVUELTO: { icon: 'fa-solid fa-rotate-left', color: '#f97316', bg: 'rgba(249, 115, 22, 0.14)' },
  SALIDA_COMPANIA: { icon: 'fa-solid fa-truck-fast', color: '#8b5cf6', bg: 'rgba(139, 92, 246, 0.15)' },
  TICKET_FINALIZADO: { icon: 'fa-solid fa-circle-check', color: '#10b981', bg: 'rgba(16, 185, 129, 0.16)' },
  OCR_DISCREPANCIA: { icon: 'fa-solid fa-wand-magic-sparkles', color: '#ef4444', bg: 'rgba(239, 68, 68, 0.14)' },
  RECOLECCION_RESETEADA: { icon: 'fa-solid fa-arrows-rotate', color: '#eab308', bg: 'rgba(234, 179, 8, 0.15)' },
  ACTUALIZACION_APP: { icon: 'fa-solid fa-mobile-screen-button', color: '#3b82f6', bg: 'rgba(59, 130, 246, 0.15)' },
};

const EVENTOS_MODO_BASE = new Set(['TICKET_CREADO', 'ENVIADO_RECEPTORIA', 'TICKET_FINALIZADO', 'ACTUALIZACION_APP']);

type FiltroCategoria = 'TODOS' | 'TICKETS' | 'OPERACION' | 'OTROS';

interface Props {
  compacto?: boolean;
}

export const NotificacionesConfigPanel: React.FC<Props> = ({ compacto = false }) => {
  const queryClient = useQueryClient();
  const [eventosEdit, setEventosEdit] = useState<ReglaEventoNotifItem[]>([]);
  const [hayCambios, setHayCambios] = useState(false);
  const [filtroCat, setFiltroCat] = useState<FiltroCategoria>('TODOS');

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['configuracion-notificaciones-reglas'],
    queryFn: () => sistemaApi.getReglasNotificaciones(),
  });

  const roles: RolNotifItem[] = data?.roles || [];

  useEffect(() => {
    if (data?.eventos) {
      setEventosEdit(data.eventos.map((e) => ({ ...e, rolesIds: [...(e.rolesIds || [])] })));
      setHayCambios(false);
    }
  }, [data]);

  const descartarCambios = () => {
    if (data?.eventos) {
      setEventosEdit(data.eventos.map((e) => ({ ...e, rolesIds: [...(e.rolesIds || [])] })));
      setHayCambios(false);
    }
  };

  const guardarMutation = useMutation({
    mutationFn: () =>
      sistemaApi.guardarReglasNotificaciones(
        eventosEdit.map((e) => ({
          evento: e.evento,
          habilitado: e.habilitado,
          campana: e.campana,
          push: e.push,
          rolesIds: e.rolesIds,
        }))
      ),
    onSuccess: (resp) => {
      queryClient.invalidateQueries({ queryKey: ['configuracion-notificaciones-reglas'] });
      setHayCambios(false);
      Swal.fire({
        icon: 'success',
        title: 'Reglas Guardadas',
        text: resp?.message || 'Aplicadas de inmediato en Web, PWA y App Expo.',
        showConfirmButton: false,
        showCloseButton: true,
        timer: 2600,
        timerProgressBar: true,
      });
    },
    onError: (err: any) => {
      Swal.fire({
        icon: 'error',
        title: 'Error al guardar',
        text: err?.response?.data?.message || 'No se pudo guardar la configuración de notificaciones.',
        confirmButtonColor: '#ef4444',
      });
    },
  });

  const actualizarEvento = (eventoCod: string, updater: (prev: ReglaEventoNotifItem) => ReglaEventoNotifItem) => {
    setEventosEdit((prev) => prev.map((e) => (e.evento === eventoCod ? updater(e) : e)));
    setHayCambios(true);
  };

  const toggleMaestro = (eventoCod: string) => {
    actualizarEvento(eventoCod, (ev) => {
      const next = !ev.habilitado;
      return {
        ...ev,
        habilitado: next,
        campana: next ? (ev.campana || (!ev.campana && !ev.push)) : false,
        push: next ? (ev.push || (!ev.campana && !ev.push)) : false,
      };
    });
  };

  const toggleCanal = (eventoCod: string, canal: 'campana' | 'push') => {
    actualizarEvento(eventoCod, (ev) => {
      const nextVal = !ev[canal];
      const nextCampana = canal === 'campana' ? nextVal : ev.campana;
      const nextPush = canal === 'push' ? nextVal : ev.push;
      return {
        ...ev,
        campana: nextCampana,
        push: nextPush,
        habilitado: nextCampana || nextPush,
      };
    });
  };

  const toggleRol = (eventoCod: string, rolId: number) => {
    actualizarEvento(eventoCod, (ev) => {
      const existe = ev.rolesIds.includes(rolId);
      return {
        ...ev,
        rolesIds: existe ? ev.rolesIds.filter((id) => id !== rolId) : [...ev.rolesIds, rolId],
      };
    });
  };

  const aplicarPreset = (preset: 'BASE' | 'SOLO_CAMPANA' | 'TODO' | 'SILENCIAR') => {
    setEventosEdit((prev) =>
      prev.map((ev) => {
        if (preset === 'BASE') {
          const on = EVENTOS_MODO_BASE.has(ev.evento);
          return { ...ev, habilitado: on, campana: on, push: on };
        }
        if (preset === 'SOLO_CAMPANA') {
          const on = ev.habilitado || EVENTOS_MODO_BASE.has(ev.evento);
          return { ...ev, habilitado: on, campana: on, push: false };
        }
        if (preset === 'TODO') {
          return {
            ...ev,
            habilitado: true,
            campana: true,
            push: true,
            rolesIds: ev.rolesIds.length > 0 ? ev.rolesIds : roles.map((r) => r.id),
          };
        }
        return { ...ev, habilitado: false, campana: false, push: false };
      })
    );
    setHayCambios(true);
  };

  const resumen = useMemo(() => {
    const activos = eventosEdit.filter((e) => e.habilitado && (e.campana || e.push)).length;
    const conCampana = eventosEdit.filter((e) => e.habilitado && e.campana).length;
    const conPush = eventosEdit.filter((e) => e.habilitado && e.push).length;
    const tickets = eventosEdit.filter((e) => e.categoria === 'TICKETS').length;
    const operacion = eventosEdit.filter((e) => e.categoria === 'OPERACION').length;
    const otros = eventosEdit.filter((e) => e.categoria !== 'TICKETS' && e.categoria !== 'OPERACION').length;
    return { activos, conCampana, conPush, total: eventosEdit.length, tickets, operacion, otros };
  }, [eventosEdit]);

  const eventosVisibles = useMemo(() => {
    if (filtroCat === 'TODOS') return eventosEdit;
    if (filtroCat === 'TICKETS') return eventosEdit.filter((e) => e.categoria === 'TICKETS');
    if (filtroCat === 'OPERACION') return eventosEdit.filter((e) => e.categoria === 'OPERACION');
    return eventosEdit.filter((e) => e.categoria !== 'TICKETS' && e.categoria !== 'OPERACION');
  }, [eventosEdit, filtroCat]);

  if (isLoading) {
    return (
      <div className={`tzl-nc-wrap ${compacto ? 'is-compact' : ''}`}>
        <div className="tzl-nc-matrix" style={{ padding: '40px 24px', textAlign: 'center', color: 'var(--nc-muted)' }}>
          <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: '22px', marginBottom: '10px', color: '#10b981' }}></i>
          <div style={{ fontSize: '13.5px', fontWeight: 700 }}>Cargando centro de notificaciones...</div>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className={`tzl-nc-wrap ${compacto ? 'is-compact' : ''}`}>
        <div className="tzl-nc-matrix" style={{ padding: '28px 24px', textAlign: 'center' }}>
          <div style={{ fontWeight: 800, color: '#ef4444', marginBottom: '10px' }}>
            No se pudo cargar la configuración de notificaciones
          </div>
          <button type="button" onClick={() => refetch()} className="tzl-nc-preset-btn">
            <i className="fa-solid fa-rotate-right"></i> Reintentar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`tzl-nc-wrap ${compacto ? 'is-compact' : ''}`}>
      {/* HERO EJECUTIVO CARBONO FLEET PRO */}
      <section className="tzl-nc-hero">
        <div className="tzl-nc-hero-top">
          <div style={{ flex: '1 1 320px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span className="tzl-nc-kicker">
                <i className="fa-solid fa-bell"></i> Control Omnicanal · Web, PWA &amp; Expo
              </span>
              <span className="tzl-nc-badge-mode">
                <i className="fa-solid fa-sliders"></i>
                {data?.esConfiguracionBase ? 'Modo Base' : 'Personalizado'}
              </span>
              {data?.actualizadoPor && (
                <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                  Último cambio por <strong style={{ color: '#e2e8f0' }}>{data.actualizadoPor}</strong>
                </span>
              )}
            </div>
            <h2 className="tzl-nc-title">Centro de Reglas de Notificaciones</h2>
            <p className="tzl-nc-sub">
              Define con precisión qué eventos se registran en la <strong style={{ color: '#e2e8f0' }}>Campana</strong>, cuáles
              envían alerta <strong style={{ color: '#e2e8f0' }}>Push al celular</strong> y exactamente a qué{' '}
              <strong style={{ color: '#e2e8f0' }}>roles</strong> notificar.
            </p>
          </div>

          <div className="tzl-nc-hero-right">
            <div className="tzl-nc-stat-group">
              <div className="tzl-nc-stat">
                <div className="tzl-nc-stat-val" style={{ color: '#34d399' }}>
                  {resumen.activos}/{resumen.total}
                </div>
                <div className="tzl-nc-stat-lbl">Activos</div>
              </div>
              <div className="tzl-nc-stat">
                <div className="tzl-nc-stat-val" style={{ color: '#38bdf8' }}>
                  {resumen.conCampana}
                </div>
                <div className="tzl-nc-stat-lbl">Campana</div>
              </div>
              <div className="tzl-nc-stat">
                <div className="tzl-nc-stat-val" style={{ color: '#c4b5fd' }}>
                  {resumen.conPush}
                </div>
                <div className="tzl-nc-stat-lbl">Push</div>
              </div>
            </div>

            <button
              type="button"
              disabled={guardarMutation.isPending}
              onClick={() => guardarMutation.mutate()}
              className={`tzl-nc-btn-save ${hayCambios ? 'is-dirty' : ''}`}
            >
              <i className={`fa-solid ${guardarMutation.isPending ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`}></i>
              <span>
                {guardarMutation.isPending ? 'Guardando...' : hayCambios ? 'Guardar Cambios' : 'Guardar'}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* BARRA DE CATEGORÍAS Y ATAJOS RÁPIDOS */}
      <div className="tzl-nc-toolbar">
        <div className="tzl-nc-tabs" role="tablist" aria-label="Filtrar eventos por categoría">
          <button
            type="button"
            role="tab"
            aria-selected={filtroCat === 'TODOS'}
            onClick={() => setFiltroCat('TODOS')}
            className={`tzl-nc-tab ${filtroCat === 'TODOS' ? 'is-active' : ''}`}
          >
            <span>Todos</span>
            <span className="tzl-nc-tab-count">{resumen.total}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filtroCat === 'TICKETS'}
            onClick={() => setFiltroCat('TICKETS')}
            className={`tzl-nc-tab ${filtroCat === 'TICKETS' ? 'is-active' : ''}`}
          >
            <span>Ruta &amp; Tickets</span>
            <span className="tzl-nc-tab-count">{resumen.tickets}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filtroCat === 'OPERACION'}
            onClick={() => setFiltroCat('OPERACION')}
            className={`tzl-nc-tab ${filtroCat === 'OPERACION' ? 'is-active' : ''}`}
          >
            <span>Receptoría &amp; Cierre</span>
            <span className="tzl-nc-tab-count">{resumen.operacion}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filtroCat === 'OTROS'}
            onClick={() => setFiltroCat('OTROS')}
            className={`tzl-nc-tab ${filtroCat === 'OTROS' ? 'is-active' : ''}`}
          >
            <span>IA &amp; Sistema</span>
            <span className="tzl-nc-tab-count">{resumen.otros}</span>
          </button>
        </div>

        <div className="tzl-nc-presets">
          <span className="tzl-nc-presets-lbl">Perfiles:</span>
          <button type="button" onClick={() => aplicarPreset('BASE')} className="tzl-nc-preset-btn is-primary">
            <i className="fa-solid fa-bolt"></i>
            <span>Modo Base</span>
          </button>
          <button type="button" onClick={() => aplicarPreset('SOLO_CAMPANA')} className="tzl-nc-preset-btn">
            <i className="fa-solid fa-bell-slash"></i>
            <span>Sin Push</span>
          </button>
          <button type="button" onClick={() => aplicarPreset('TODO')} className="tzl-nc-preset-btn">
            <i className="fa-solid fa-check-double"></i>
            <span>Activar Todo</span>
          </button>
          <button type="button" onClick={() => aplicarPreset('SILENCIAR')} className="tzl-nc-preset-btn is-danger">
            <i className="fa-solid fa-volume-xmark"></i>
            <span>Silenciar</span>
          </button>
        </div>
      </div>

      {/* MATRIZ EJECUTIVA DE EVENTOS × CANALES × ROLES */}
      <div className="tzl-nc-matrix">
        <div className="tzl-nc-matrix-head">
          <div>Evento Operativo</div>
          <div className="is-center">
            <i className="fa-solid fa-bell" style={{ marginRight: '5px', color: '#0284c7' }}></i>Campana
          </div>
          <div className="is-center">
            <i className="fa-solid fa-mobile-screen-button" style={{ marginRight: '5px', color: '#7c3aed' }}></i>Push
          </div>
          <div>Roles Destinatarios (TB_ROLES)</div>
          <div className="is-center">Estado</div>
        </div>

        {eventosVisibles.map((ev) => {
          const vis = EVENTO_VISUAL[ev.evento] || {
            icon: 'fa-solid fa-bell',
            color: '#2563eb',
            bg: 'rgba(37, 99, 235, 0.14)',
          };
          const activo = ev.habilitado && (ev.campana || ev.push);
          const campanaOn = ev.habilitado && ev.campana;
          const pushOn = ev.habilitado && ev.push;

          return (
            <div key={ev.evento} className={`tzl-nc-row ${activo ? '' : 'is-muted'}`}>
              {/* 1. Evento */}
              <div className="tzl-nc-event-cell">
                <div className="tzl-nc-event-icon" style={{ background: vis.bg, color: vis.color }}>
                  <i className={vis.icon}></i>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="tzl-nc-event-title">
                    <span className={`tzl-nc-status-dot ${activo ? 'is-on' : ''}`}></span>
                    <span>{ev.nombre}</span>
                  </div>
                  <p className="tzl-nc-event-desc">{ev.descripcion}</p>
                </div>
              </div>

              {/* 2. Canal Campana */}
              <div className="tzl-nc-channel-cell">
                <span className="tzl-nc-channel-mobile-lbl">Campana</span>
                <label className="tzl-switch-label" title="Mostrar en Campana (Web, PWA y Expo)">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={`Campana para ${ev.nombre}`}
                    checked={campanaOn}
                    onChange={() => toggleCanal(ev.evento, 'campana')}
                    className="tzl-switch-input tone-bell"
                  />
                </label>
              </div>

              {/* 3. Canal Push Móvil */}
              <div className="tzl-nc-channel-cell">
                <span className="tzl-nc-channel-mobile-lbl">Push Móvil</span>
                <label className="tzl-switch-label" title="Enviar alerta Push al celular (FCM)">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={`Push móvil para ${ev.nombre}`}
                    checked={pushOn}
                    onChange={() => toggleCanal(ev.evento, 'push')}
                    className="tzl-switch-input tone-push"
                  />
                </label>
              </div>

              {/* 4. Roles Dinámicos */}
              <div className="tzl-nc-roles-cell">
                <div className="tzl-nc-roles-list">
                  {roles.map((r) => {
                    const checked = ev.rolesIds.includes(r.id);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        aria-pressed={checked}
                        onClick={() => toggleRol(ev.evento, r.id)}
                        title={
                          r.esSoloPropios
                            ? `${r.nombre}: solo notifica al dueño del ticket`
                            : `${r.nombre}: notifica a todos los usuarios activos con este rol`
                        }
                        className={`tzl-nc-role-chip ${checked ? 'is-checked' : ''}`}
                      >
                        <span className="tzl-nc-role-dot"></span>
                        <span>{r.nombre}</span>
                        {r.esSoloPropios && <span className="tzl-nc-role-tag">(Dueño)</span>}
                      </button>
                    );
                  })}
                  {ev.rolesIds.length === 0 && activo && (
                    <span className="tzl-nc-warn-roles">
                      <i className="fa-solid fa-triangle-exclamation"></i> Sin destinatarios
                    </span>
                  )}
                </div>

                <div className="tzl-nc-role-actions">
                  <button
                    type="button"
                    title="Seleccionar todos los roles"
                    onClick={() =>
                      actualizarEvento(ev.evento, (x) => ({ ...x, rolesIds: roles.map((r) => r.id) }))
                    }
                    className="tzl-nc-icon-mini"
                  >
                    <i className="fa-solid fa-check-double"></i>
                  </button>
                  <button
                    type="button"
                    title="Quitar todos los roles"
                    onClick={() => actualizarEvento(ev.evento, (x) => ({ ...x, rolesIds: [] }))}
                    className="tzl-nc-icon-mini"
                  >
                    <i className="fa-solid fa-xmark"></i>
                  </button>
                </div>
              </div>

              {/* 5. Switch Maestro */}
              <div className="tzl-nc-channel-cell">
                <span className="tzl-nc-channel-mobile-lbl">Activo</span>
                <label className="tzl-switch-label" title={activo ? 'Desactivar evento' : 'Activar evento'}>
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={`Activar ${ev.nombre}`}
                    checked={activo}
                    onChange={() => toggleMaestro(ev.evento)}
                    className="tzl-switch-input tone-master"
                  />
                </label>
              </div>
            </div>
          );
        })}
      </div>

      {/* BARRA FLOTANTE CUANDO HAY CAMBIOS SIN GUARDAR */}
      {hayCambios && (
        <div className="tzl-nc-sticky-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', fontWeight: 700 }}>
            <span
              style={{
                width: '9px',
                height: '9px',
                borderRadius: '50%',
                background: '#34d399',
                boxShadow: '0 0 0 4px rgba(52, 211, 153, 0.22)',
              }}
            ></span>
            <span>Tienes cambios pendientes por aplicar en Web, PWA y App Expo</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={descartarCambios}
              disabled={guardarMutation.isPending}
              style={{
                height: '36px',
                padding: '0 14px',
                borderRadius: '9px',
                border: '1px solid rgba(148, 163, 184, 0.35)',
                background: 'transparent',
                color: '#cbd5e1',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Descartar
            </button>
            <button
              type="button"
              disabled={guardarMutation.isPending}
              onClick={() => guardarMutation.mutate()}
              className="tzl-nc-btn-save is-dirty"
              style={{ height: '36px', fontSize: '12.5px', padding: '0 16px' }}
            >
              <i className={`fa-solid ${guardarMutation.isPending ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`}></i>
              <span>{guardarMutation.isPending ? 'Guardando...' : 'Guardar Cambios'}</span>
            </button>
          </div>
        </div>
      )}

      {/* NOTA INFORMATIVA */}
      <div className="tzl-nc-footer-note">
        <i className="fa-solid fa-shield-halved" style={{ color: '#10b981', fontSize: '15px', marginTop: '2px' }}></i>
        <div>
          <strong>Entrega inteligente por rol:</strong> Al activar un rol propio (como <strong>Chofer</strong>), la alerta se
          envía exclusivamente al chofer asignado a ese ticket y nunca al resto de la flota. Quien ejecuta la acción no recibe
          auto-notificaciones. Todo nuevo rol creado en <strong>Usuarios &amp; Roles</strong> aparece automáticamente en esta
          matriz.
        </div>
      </div>
    </div>
  );
};
