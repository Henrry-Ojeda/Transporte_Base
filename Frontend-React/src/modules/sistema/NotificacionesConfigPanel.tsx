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
  TICKET_CREADO: { icon: 'fa-solid fa-ticket', color: '#0284c7', bg: 'rgba(14, 165, 233, 0.14)' },
  FINCA_AGREGADA: { icon: 'fa-solid fa-droplet', color: '#059669', bg: 'rgba(16, 185, 129, 0.14)' },
  ENVIADO_RECEPTORIA: { icon: 'fa-solid fa-industry', color: '#d97706', bg: 'rgba(245, 158, 11, 0.15)' },
  TICKET_DEVUELTO: { icon: 'fa-solid fa-rotate-left', color: '#ea580c', bg: 'rgba(234, 88, 12, 0.14)' },
  SALIDA_COMPANIA: { icon: 'fa-solid fa-truck-fast', color: '#7c3aed', bg: 'rgba(124, 58, 237, 0.14)' },
  TICKET_FINALIZADO: { icon: 'fa-solid fa-circle-check', color: '#10b981', bg: 'rgba(16, 185, 129, 0.16)' },
  OCR_DISCREPANCIA: { icon: 'fa-solid fa-wand-magic-sparkles', color: '#dc2626', bg: 'rgba(239, 68, 68, 0.14)' },
  RECOLECCION_RESETEADA: { icon: 'fa-solid fa-arrows-rotate', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.14)' },
  ACTUALIZACION_APP: { icon: 'fa-solid fa-mobile-screen-button', color: '#2563eb', bg: 'rgba(37, 99, 235, 0.14)' },
};

const EVENTOS_MODO_BASE = new Set(['TICKET_CREADO', 'ENVIADO_RECEPTORIA', 'TICKET_FINALIZADO', 'ACTUALIZACION_APP']);

interface Props {
  compacto?: boolean;
}

export const NotificacionesConfigPanel: React.FC<Props> = ({ compacto = false }) => {
  const queryClient = useQueryClient();
  const [eventosEdit, setEventosEdit] = useState<ReglaEventoNotifItem[]>([]);
  const [hayCambios, setHayCambios] = useState(false);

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
        title: 'Notificaciones Actualizadas',
        text: resp?.message || 'Reglas guardadas. Aplican de inmediato en Web, PWA y App Expo.',
        confirmButtonColor: '#059669',
        timer: 2500,
        showConfirmButton: false,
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
    return { activos, conCampana, conPush, total: eventosEdit.length };
  }, [eventosEdit]);

  if (isLoading) {
    return (
      <div className="content-card" style={{ padding: '32px', textAlign: 'center', color: '#64748b' }}>
        <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: '22px', marginBottom: '8px' }}></i>
        <div style={{ fontSize: '13.5px', fontWeight: 700 }}>Cargando configuración de notificaciones...</div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="content-card" style={{ padding: '24px', textAlign: 'center', color: '#dc2626' }}>
        <div style={{ fontWeight: 800, marginBottom: '8px' }}>No se pudo cargar la configuración de notificaciones</div>
        <button
          type="button"
          onClick={() => refetch()}
          style={{
            padding: '8px 16px',
            borderRadius: '10px',
            border: '1px solid #cbd5e1',
            background: '#ffffff',
            color: '#0f172a',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          Reintentar
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* ENCABEZADO Y RESUMEN */}
      <div
        className="content-card"
        style={{
          padding: compacto ? '16px' : '22px 24px',
          borderRadius: '16px',
          border: '1.5px solid rgba(245, 158, 11, 0.35)',
          background: 'linear-gradient(135deg, rgba(245,158,11,0.08) 0%, rgba(255,255,255,0.96) 100%)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '14px' }}>
          <div style={{ flex: '1 1 320px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '4px 10px',
                  borderRadius: '999px',
                  fontSize: '11px',
                  fontWeight: 900,
                  background: '#f59e0b',
                  color: '#ffffff',
                }}
              >
                <i className="fa-solid fa-bell"></i> CONTROL GLOBAL · WEB, PWA Y EXPO
              </span>
              {data?.esConfiguracionBase && (
                <span
                  style={{
                    padding: '4px 10px',
                    borderRadius: '999px',
                    fontSize: '11px',
                    fontWeight: 800,
                    background: '#e0f2fe',
                    color: '#0369a1',
                  }}
                >
                  Modo Base Activo
                </span>
              )}
            </div>
            <h2 style={{ margin: '8px 0 4px 0', fontSize: compacto ? '16px' : '19px', fontWeight: 900, color: '#0f172a' }}>
              Personalización de Notificaciones por Evento, Canal y Rol
            </h2>
            <p style={{ margin: 0, fontSize: '12.5px', color: '#475569', lineHeight: 1.5 }}>
              Elige exactamente qué eventos notifican, si llegan a la <strong>Campana 🔔</strong> (Web/PWA/Expo), como{' '}
              <strong>Push móvil 📲</strong> (celular) o ambos, y a qué <strong>roles</strong> de tu empresa se envían.
            </p>
            <div style={{ display: 'flex', gap: '14px', marginTop: '10px', flexWrap: 'wrap', fontSize: '12px', fontWeight: 800 }}>
              <span style={{ color: '#059669' }}>
                <i className="fa-solid fa-check-circle" style={{ marginRight: '5px' }}></i>
                {resumen.activos}/{resumen.total} eventos activos
              </span>
              <span style={{ color: '#0284c7' }}>
                <i className="fa-solid fa-bell" style={{ marginRight: '5px' }}></i>
                {resumen.conCampana} en Campana
              </span>
              <span style={{ color: '#7c3aed' }}>
                <i className="fa-solid fa-mobile-screen-button" style={{ marginRight: '5px' }}></i>
                {resumen.conPush} con Push móvil
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
            <button
              type="button"
              disabled={guardarMutation.isPending}
              onClick={() => guardarMutation.mutate()}
              style={{
                padding: '11px 20px',
                borderRadius: '12px',
                border: 'none',
                background: hayCambios
                  ? 'linear-gradient(135deg, #10b981, #059669)'
                  : 'linear-gradient(135deg, #334155, #1e293b)',
                color: '#ffffff',
                fontWeight: 900,
                fontSize: '13px',
                cursor: guardarMutation.isPending ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                boxShadow: hayCambios ? '0 4px 14px rgba(16,185,129,0.35)' : 'none',
              }}
            >
              <i className={`fa-solid ${guardarMutation.isPending ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`}></i>
              {guardarMutation.isPending
                ? 'Guardando...'
                : hayCambios
                  ? 'Guardar Cambios'
                  : 'Guardar Configuración'}
            </button>
            {hayCambios && (
              <span style={{ fontSize: '11px', fontWeight: 800, color: '#d97706' }}>
                ● Tienes cambios sin guardar
              </span>
            )}
          </div>
        </div>

        {/* BARRA DE PRESETS RÁPIDOS */}
        <div
          style={{
            marginTop: '14px',
            paddingTop: '12px',
            borderTop: '1px solid rgba(148, 163, 184, 0.25)',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#64748b', marginRight: '4px' }}>
            Atajos rápidos:
          </span>
          <button
            type="button"
            onClick={() => aplicarPreset('BASE')}
            style={{
              padding: '6px 11px',
              borderRadius: '8px',
              border: '1px solid #86efac',
              background: '#ecfdf5',
              color: '#065f46',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            ⚡ Modo Base (Crear, Receptoría y Finalizar)
          </button>
          <button
            type="button"
            onClick={() => aplicarPreset('SOLO_CAMPANA')}
            style={{
              padding: '6px 11px',
              borderRadius: '8px',
              border: '1px solid #bae6fd',
              background: '#f0f9ff',
              color: '#0369a1',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            🔕 Solo Campana (Sin Push)
          </button>
          <button
            type="button"
            onClick={() => aplicarPreset('TODO')}
            style={{
              padding: '6px 11px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              background: '#f8fafc',
              color: '#334155',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            📢 Activar Todo
          </button>
          <button
            type="button"
            onClick={() => aplicarPreset('SILENCIAR')}
            style={{
              padding: '6px 11px',
              borderRadius: '8px',
              border: '1px solid #fecaca',
              background: '#fef2f2',
              color: '#b91c1c',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            🔇 Silenciar Todo
          </button>
        </div>
      </div>

      {/* LISTA DE EVENTOS CON CANALES SEPARADOS Y ROLES DINÁMICOS */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {eventosEdit.map((ev) => {
          const vis = EVENTO_VISUAL[ev.evento] || {
            icon: 'fa-solid fa-bell',
            color: '#2563eb',
            bg: 'rgba(37, 99, 235, 0.14)',
          };
          const activo = ev.habilitado && (ev.campana || ev.push);

          return (
            <div
              key={ev.evento}
              className="content-card"
              style={{
                padding: compacto ? '14px' : '16px 20px',
                borderRadius: '14px',
                border: activo ? `1.5px solid ${vis.color}55` : '1px solid #e2e8f0',
                opacity: activo ? 1 : 0.78,
                transition: 'all 0.2s ease',
              }}
            >
              {/* Fila superior: Info del evento + Controles de canal */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '14px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: '1 1 280px' }}>
                  <div
                    style={{
                      width: '40px',
                      height: '40px',
                      borderRadius: '11px',
                      background: vis.bg,
                      color: vis.color,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '16px',
                      flexShrink: 0,
                    }}
                  >
                    <i className={vis.icon}></i>
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '14.5px', color: '#0f172a' }}>{ev.nombre}</strong>
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 900,
                          padding: '2px 7px',
                          borderRadius: '999px',
                          background: activo ? '#dcfce7' : '#f1f5f9',
                          color: activo ? '#166534' : '#64748b',
                        }}
                      >
                        {activo ? 'ACTIVO' : 'APAGADO'}
                      </span>
                    </div>
                    <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#64748b', lineHeight: 1.4 }}>
                      {ev.descripcion}
                    </p>
                  </div>
                </div>

                {/* Controles separados: Maestro | Campana 🔔 | Push Móvil 📲 */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => toggleCanal(ev.evento, 'campana')}
                    title="Mostrar en la Campana de notificaciones (Web, PWA y App Expo)"
                    style={{
                      padding: '7px 12px',
                      borderRadius: '10px',
                      border: ev.habilitado && ev.campana ? '1.5px solid #0284c7' : '1px solid #cbd5e1',
                      background: ev.habilitado && ev.campana ? '#e0f2fe' : '#f8fafc',
                      color: ev.habilitado && ev.campana ? '#0369a1' : '#64748b',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <i className="fa-solid fa-bell"></i>
                    <span>Campana: {ev.habilitado && ev.campana ? 'SÍ' : 'NO'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleCanal(ev.evento, 'push')}
                    title="Enviar alerta Push al teléfono (Firebase FCM en App Expo)"
                    style={{
                      padding: '7px 12px',
                      borderRadius: '10px',
                      border: ev.habilitado && ev.push ? '1.5px solid #7c3aed' : '1px solid #cbd5e1',
                      background: ev.habilitado && ev.push ? '#f3e8ff' : '#f8fafc',
                      color: ev.habilitado && ev.push ? '#6d28d9' : '#64748b',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <i className="fa-solid fa-mobile-screen-button"></i>
                    <span>Push Móvil: {ev.habilitado && ev.push ? 'SÍ' : 'NO'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleMaestro(ev.evento)}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '10px',
                      border: 'none',
                      background: activo ? '#059669' : '#94a3b8',
                      color: '#ffffff',
                      fontSize: '12px',
                      fontWeight: 900,
                      cursor: 'pointer',
                      minWidth: '82px',
                    }}
                  >
                    {activo ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              {/* Fila inferior: Roles destinatarios dinámicos desde TB_ROLES */}
              <div
                style={{
                  marginTop: '12px',
                  paddingTop: '10px',
                  borderTop: '1px dashed rgba(148, 163, 184, 0.35)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', flex: 1 }}>
                  <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#64748b', marginRight: '4px' }}>
                    Enviar a roles:
                  </span>
                  {roles.map((r) => {
                    const checked = ev.rolesIds.includes(r.id);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => toggleRol(ev.evento, r.id)}
                        title={
                          r.esSoloPropios
                            ? `${r.nombre}: solo se notifica al usuario dueño del ticket`
                            : `${r.nombre}: se notifica a todos los usuarios activos con este rol`
                        }
                        style={{
                          padding: '5px 10px',
                          borderRadius: '999px',
                          border: checked ? '1.5px solid #059669' : '1px solid #cbd5e1',
                          background: checked ? '#dcfce7' : '#f8fafc',
                          color: checked ? '#065f46' : '#64748b',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                        }}
                      >
                        <i className={`fa-solid ${checked ? 'fa-square-check' : 'fa-regular fa-square'}`}></i>
                        <span>{r.nombre}</span>
                        {r.esSoloPropios && (
                          <span style={{ fontSize: '9.5px', opacity: 0.8 }}>(Dueño)</span>
                        )}
                      </button>
                    );
                  })}
                  {ev.rolesIds.length === 0 && activo && (
                    <span style={{ fontSize: '11px', fontWeight: 800, color: '#dc2626' }}>
                      ⚠️ Sin roles marcados (no se enviará a nadie)
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() =>
                      actualizarEvento(ev.evento, (x) => ({ ...x, rolesIds: roles.map((r) => r.id) }))
                    }
                    style={{
                      padding: '4px 8px',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e1',
                      background: 'transparent',
                      color: '#475569',
                      fontSize: '10.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => actualizarEvento(ev.evento, (x) => ({ ...x, rolesIds: [] }))}
                    style={{
                      padding: '4px 8px',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e1',
                      background: 'transparent',
                      color: '#475569',
                      fontSize: '10.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Ninguno
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Nota informativa de alcance inteligente */}
      <div
        style={{
          padding: '13px 16px',
          borderRadius: '12px',
          background: '#eff6ff',
          border: '1px solid #bfdbfe',
          color: '#1e3a8a',
          fontSize: '12px',
          lineHeight: 1.5,
          display: 'flex',
          alignItems: 'flex-start',
          gap: '10px',
        }}
      >
        <i className="fa-solid fa-circle-info" style={{ fontSize: '16px', marginTop: '2px', color: '#2563eb' }}></i>
        <div>
          <strong>Regla inteligente de entrega:</strong> Si marcas un rol operativo propio (como <strong>Chofer</strong>), la
          notificación solo le llegará al chofer dueño de ese ticket, nunca a los demás choferes. Además, quien ejecuta la
          acción no se auto-notifica para evitar ruido innecesario. Cualquier rol nuevo que crees en{' '}
          <strong>Usuarios &amp; Roles</strong> aparecerá automáticamente aquí.
        </div>
      </div>
    </div>
  );
};
