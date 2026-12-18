import React, { useEffect, useId, useRef, useState } from 'react';

interface Props {
  visible: boolean;
  empresaNombre?: string;
  receptoriaNombre?: string | null;
  tieneBufala?: boolean;
  onClose: () => void;
}

interface PasoGuia {
  id: number;
  shortLabel: string;
  kicker: string;
  titulo: string;
  subtitulo: string;
  accent: string;
  bullets: string[];
  tip: string;
}

export const GuiaRapidaChoferPwaModal: React.FC<Props> = ({
  visible,
  empresaNombre,
  receptoriaNombre,
  tieneBufala = false,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const [pasoIdx, setPasoIdx] = useState(0);
  const [modoToggleDemo, setModoToggleDemo] = useState<'LOGISTICA' | 'LIBRE'>('LOGISTICA');

  const nombreReceptoria = (receptoriaNombre || '').trim() || 'Receptoría';

  const pasos: PasoGuia[] = [
    {
      id: 1,
      shortLabel: '1. Ticket',
      kicker: 'PASO 1 DE 7 • CREAR, INICIAR O ELIMINAR TICKET',
      titulo: 'Cómo crear, abrir o eliminar tu Ticket',
      subtitulo: 'El ticket es tu hoja de viaje del día donde se registran todas las fincas que recolectas.',
      accent: '#10b981',
      bullets: [
        'Si Administración ya te asignó una ruta hoy, toca "▶️ Iniciar Ruta (Activar GPS)" o "🥛 Agregar Fincas" en "Tickets de Hoy" para empezar.',
        'Para abrir un viaje nuevo por tu cuenta, toca "➕ Iniciar Nuevo Viaje". Funciona incluso sin internet y sincroniza al volver la señal.',
        '🗑️ Eliminar Ticket: solo puedes eliminar tickets en estado ABIERTO que hayas creado tú mismo. Los tickets asignados por Administración, en Receptoría o Finalizados NO se pueden eliminar.',
      ],
      tip: 'Puedes tener hasta 2 tickets normales abiertos el mismo día (ej. mañana y tarde). Si Receptoría te devuelve uno con "↩️ DEVUELTO POR RECEPTORÍA", ese no cuenta en el límite y podrás tener hasta 3 abiertos.',
    },
    {
      id: 2,
      shortLabel: '2. Ruta y GPS',
      kicker: 'PASO 2 DE 7 • RUTA LOGÍSTICA, LIBRE Y GPS',
      titulo: 'Ruta Logística, Ruta Libre y Uso del GPS',
      subtitulo: 'Elige la modalidad del día; la app combina rutas y cuida tu GPS automáticamente.',
      accent: '#38bdf8',
      bullets: [
        '🧭 Ruta Logística: puedes llevar 1 o varias rutas combinadas; la app muestra todas sus fincas y cuántas faltan. Si necesitas una finca extra, activa "Todas".',
        '🆓 Ruta Libre: escoge cualquier finca del catálogo en el orden que prefieras, sin circuito fijo.',
        '📍 GPS en ruta: tu ubicación se mantiene activa mientras el ticket esté ABIERTO (se apaga sola al despachar). La Guía "Ver GPS / Ir con GPS" solo aparece si la finca tiene coordenadas guardadas.',
      ],
      tip: 'Puedes recolectar la misma finca en varios tickets el mismo día (ej. mañana y tarde), pero NUNCA con los mismos litros exactos del mismo tipo de leche el mismo día. Si otro chofer la tiene en un ticket aún abierto, espera a que cierre su ticket.',
    },
    {
      id: 3,
      shortLabel: '3. Agregar Finca',
      kicker: 'PASO 3 DE 7 • LITROS, RECIBO Y COORDENADAS',
      titulo: 'Cómo registrar Litros, Recibo y Novedades',
      subtitulo: 'Registra cada finca en el orden exacto de visita en menos de 15 segundos.',
      accent: '#f59e0b',
      bullets: [
        `Selecciona la finca, ingresa los litros${tieneBufala ? ' (Vaca o Búfala)' : ''} y marca si la leche llegó ácida. El orden en que las guardas (1, 2, 3...) se conserva siempre en el historial.`,
        'Toma la foto del recibo (cámara o galería). Si la finca aún no tiene ubicación, toca "📍 Fijar Coordenadas de la Finca" estando en el lugar.',
        'Si hay novedad (leche sucia, tanque sucio, mal graduado), elige una etiqueta rápida, adjunta evidencias y toca "Guardar".',
      ],
      tip: 'Al sincronizarse todo con el servidor, las fotos se borran automáticamente del teléfono para no llenar tu memoria.',
    },
    {
      id: 4,
      shortLabel: '4. Editar / Devuelto',
      kicker: 'PASO 4 DE 7 • EDITAR FINCAS Y CORRECCIONES',
      titulo: 'Cómo editar una finca o corregir un ticket devuelto',
      subtitulo: 'Corrige litros, notas y fotos sin alterar el orden de tu recorrido.',
      accent: '#a855f7',
      bullets: [
        'Para seguir agregando fincas: al guardar te muestra la siguiente parada en ruta o "Elegir otra finca" (el botón "Ir con GPS" solo aparece si esa finca tiene coordenadas).',
        'Para corregir una parada: entra a tu ticket abierto y toca "✏️ Editar / + Nota" para cambiar litros, añadir notas con hora o editar/borrar el recibo y evidencias.',
        'Si Receptoría devuelve un ticket ("↩️ DEVUELTO POR RECEPTORÍA"), verás el motivo en naranja para corregirlo y volver a enviarlo.',
      ],
      tip: 'Editar litros o subir fotos después nunca cambia el orden cronológico en que visitaste las fincas.',
    },
    {
      id: 5,
      shortLabel: '5. Enviar Planta',
      kicker: 'PASO 5 DE 7 • CÓMO ENVIAR A RECEPTORÍA',
      titulo: `Cómo enviar tu carga a ${nombreReceptoria} o Compañías`,
      subtitulo: 'Al terminar tu recorrido, despacha la cisterna hacia su destino final.',
      accent: '#22c55e',
      bullets: [
        '🚫 No se pueden enviar tickets vacíos: debes tener al menos 1 finca y litros cargados para que aparezca y permita usar "🚚 Enviar" / "Despachar".',
        `Elige "${nombreReceptoria}" para entregar en planta, o selecciona una o varias Compañías si repartes los litros en varios destinos (en Ruta Logística el acceso rápido de cierre sale desde el 75%).`,
        'Al despachar, tu rastreo GPS se detiene automáticamente y si abres otro viaje hoy con la misma ruta, ambos tickets se mantienen separados sin sumar litros.',
      ],
      tip: 'Si todavía hay fincas pendientes por subir por falta de señal, el despacho espera y se envía apenas suban todas.',
    },
    {
      id: 6,
      shortLabel: '6. Entregas',
      kicker: 'PASO 6 DE 7 • TICKETS ASIGNADOS POR RECEPTORÍA',
      titulo: 'Cómo ver tus Entregas y Salidas Asignadas',
      subtitulo: 'Cuando Receptoría te asigna un viaje hacia otra compañía, confírmalo aquí.',
      accent: '#818cf8',
      bullets: [
        'Toca la pestaña inferior "🏢 Entregas / Receptoría" en la barra oscura de abajo.',
        'Verás tus viajes separados en "1. ENTRADAS" (hacia planta) y "2. SALIDAS" (despachos asignados hacia compañías).',
        'Al entregar en la compañía destino, abre tu viaje asignado, escribe los litros reales del medidor y sube la foto del comprobante.',
      ],
      tip: 'También puedes consultar tu historial de viajes de días anteriores cambiando la fecha arriba.',
    },
    {
      id: 7,
      shortLabel: '7. Reporte y App',
      kicker: 'PASO 7 DE 7 • REPORTE PERSONAL Y ACTUALIZACIONES',
      titulo: 'Tu Reporte Personal y Actualización Inteligente',
      subtitulo: 'Revisa tus litros recolectados, compártelos por WhatsApp y mantén la app al día.',
      accent: '#06b6d4',
      bullets: [
        'Toca la pestaña inferior "📊 Reportes" y elige "📅 Diarios", "🏭 Receptorías" o "💵 Relación Chofer" para ver tus litros y viajes del período.',
        'Selecciona las fechas (Desde / Hasta), toca "Consultar" y usa "WhatsApp / Compartir" para enviarlo o guardarlo como respaldo.',
        '📲 Actualizaciones sin llenar memoria: al actualizar la app en Android, si otorgas permiso de instalación reutiliza el archivo ya descargado sin gastar datos dos veces y lo borra al terminar.',
      ],
      tip: 'Puedes abrir esta guía cuando la necesites en Perfil ➔ 📖 Guía Rápida del Chofer.',
    },
  ];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (visible) {
      setPasoIdx(0);
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {}
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [visible]);

  useEffect(() => {
    if (!visible || pasoIdx !== 1) return;
    const timer = window.setInterval(() => {
      setModoToggleDemo((prev) => (prev === 'LOGISTICA' ? 'LIBRE' : 'LOGISTICA'));
    }, 2000);
    return () => window.clearInterval(timer);
  }, [visible, pasoIdx]);

  const paso = pasos[pasoIdx] || pasos[0];
  const esPrimero = pasoIdx === 0;
  const esUltimo = pasoIdx === pasos.length - 1;

  const renderEscena = () => {
    if (pasoIdx === 0) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%' }}>
          <div
            style={{
              background: 'rgba(16, 185, 129, 0.14)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
              borderRadius: '12px',
              padding: '10px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
              <span style={{ fontSize: '18px' }}>📋</span>
              <div>
                <div style={{ fontSize: '11.5px', fontWeight: 900, color: '#f8fafc' }}>Ticket Asignado • Admin</div>
                <div style={{ fontSize: '10px', color: '#94a3b8' }}>⏳ Por Iniciar • No eliminable</div>
              </div>
            </div>
            <span
              style={{
                background: '#059669',
                color: '#ffffff',
                fontSize: '10.5px',
                fontWeight: 900,
                padding: '5px 9px',
                borderRadius: '8px',
                whiteSpace: 'nowrap',
              }}
            >
              ▶️ Iniciar Ruta
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <div
              className="tz-guia-pulse"
              style={{
                flex: 1,
                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                color: '#ffffff',
                borderRadius: '12px',
                padding: '10px 12px',
                fontSize: '12px',
                fontWeight: 900,
                textAlign: 'center',
                boxShadow: '0 8px 20px rgba(16, 185, 129, 0.35)',
              }}
            >
              <i className="fa-solid fa-plus-circle" style={{ marginRight: '6px' }}></i>
              Iniciar Nuevo Viaje
            </div>
            <span
              style={{
                background: 'rgba(239, 68, 68, 0.16)',
                border: '1px solid rgba(248, 113, 113, 0.45)',
                color: '#fca5a5',
                fontSize: '10.5px',
                fontWeight: 900,
                padding: '10px 10px',
                borderRadius: '12px',
                whiteSpace: 'nowrap',
              }}
            >
              🗑️ Solo propio ABIERTO
            </span>
          </div>
        </div>
      );
    }

    if (pasoIdx === 1) {
      const esLog = modoToggleDemo === 'LOGISTICA';
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <div
              style={{
                padding: '10px',
                borderRadius: '12px',
                background: esLog ? 'rgba(56, 189, 248, 0.18)' : 'rgba(15, 23, 42, 0.7)',
                border: `1.5px solid ${esLog ? '#38bdf8' : '#1e293b'}`,
                transition: 'all 0.35s ease',
              }}
            >
              <div style={{ fontSize: '12px', fontWeight: 900, color: esLog ? '#38bdf8' : '#94a3b8' }}>
                🧭 Ruta Logística
              </div>
              <div style={{ fontSize: '10px', color: '#cbd5e1', marginTop: '3px' }}>Circuito guiado + avance</div>
            </div>
            <div
              style={{
                padding: '10px',
                borderRadius: '12px',
                background: !esLog ? 'rgba(16, 185, 129, 0.18)' : 'rgba(15, 23, 42, 0.7)',
                border: `1.5px solid ${!esLog ? '#10b981' : '#1e293b'}`,
                transition: 'all 0.35s ease',
              }}
            >
              <div style={{ fontSize: '12px', fontWeight: 900, color: !esLog ? '#10b981' : '#94a3b8' }}>
                🆓 Ruta Libre
              </div>
              <div style={{ fontSize: '10px', color: '#cbd5e1', marginTop: '3px' }}>Cualquier finca sin orden</div>
            </div>
          </div>
          <div
            style={{
              background: '#0f172a',
              border: '1px solid #1e293b',
              borderRadius: '10px',
              padding: '8px 10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '11px',
              color: '#cbd5e1',
            }}
          >
            <span>
              {esLog ? '📍 Guía GPS visible solo si la finca tiene coordenadas' : '🛰️ GPS activo mientras el ticket esté ABIERTO'}
            </span>
            <span style={{ color: '#38bdf8', fontWeight: 900 }}>{esLog ? 'GPS' : 'LIBRE'}</span>
          </div>
        </div>
      );
    }

    if (pasoIdx === 2) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
          <div
            style={{
              background: '#0f172a',
              border: '1px solid #334155',
              borderRadius: '12px',
              padding: '10px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div>
              <div style={{ fontSize: '11.5px', fontWeight: 900, color: '#f8fafc' }}>🌿 Finca La Esperanza</div>
              <div style={{ fontSize: '10px', color: '#94a3b8' }}>🧾 Recibo + 📷 Evidencias</div>
            </div>
            <div style={{ fontSize: '16px', fontWeight: 900, color: '#f59e0b' }}>450 L</div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {['🥛 Leche sucia', '🧼 Tanque sucio', '📷 Foto Recibo', '💾 Guardar'].map((tag) => (
              <span
                key={tag}
                style={{
                  background: 'rgba(245, 158, 11, 0.14)',
                  border: '1px solid rgba(245, 158, 11, 0.35)',
                  color: '#fcd34d',
                  fontSize: '10.5px',
                  fontWeight: 800,
                  padding: '4px 8px',
                  borderRadius: '999px',
                }}
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
      );
    }

    if (pasoIdx === 3) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
          <div
            style={{
              background: '#0f172a',
              border: '1px solid rgba(168, 85, 247, 0.45)',
              borderRadius: '12px',
              padding: '10px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <div>
              <div style={{ fontSize: '11.5px', fontWeight: 900, color: '#f8fafc' }}>#1 • California • 450 L</div>
              <div style={{ fontSize: '10px', color: '#c084fc' }}>Corrige litros, suma notas o cambia fotos</div>
            </div>
            <span
              className="tz-guia-pulse"
              style={{
                background: '#9333ea',
                color: '#ffffff',
                fontSize: '10.5px',
                fontWeight: 900,
                padding: '5px 9px',
                borderRadius: '8px',
                whiteSpace: 'nowrap',
              }}
            >
              ✏️ Editar / + Nota
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '6px' }}>
            {['➕ Siguiente Finca', '📝 + Comentario', '🖼️ Ver / Borrar Foto'].map((chip) => (
              <span
                key={chip}
                style={{
                  flex: 1,
                  textAlign: 'center',
                  background: 'rgba(168, 85, 247, 0.14)',
                  border: '1px solid rgba(168, 85, 247, 0.3)',
                  color: '#e9d5ff',
                  fontSize: '10px',
                  fontWeight: 800,
                  padding: '5px 4px',
                  borderRadius: '8px',
                }}
              >
                {chip}
              </span>
            ))}
          </div>
        </div>
      );
    }

    if (pasoIdx === 4) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', width: '100%' }}>
          <div
            style={{
              position: 'relative',
              height: '46px',
              background: '#0f172a',
              border: '1px solid #1e293b',
              borderRadius: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 14px',
              overflow: 'hidden',
            }}
          >
            <span style={{ fontSize: '11px', fontWeight: 800, color: '#94a3b8', zIndex: 2 }}>🌿 Fincas</span>
            <div
              style={{
                flex: 1,
                borderTop: '2px dashed rgba(34, 197, 94, 0.35)',
                margin: '0 10px',
                position: 'relative',
                height: '2px',
              }}
            >
              <span className="tz-guia-truck" style={{ position: 'absolute', top: '-13px', fontSize: '18px' }}>
                🚛
              </span>
            </div>
            <span style={{ fontSize: '11px', fontWeight: 900, color: '#4ade80', zIndex: 2 }}>
              🏭 {nombreReceptoria}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span
              style={{
                background: 'rgba(34, 197, 94, 0.16)',
                border: '1px solid rgba(34, 197, 94, 0.4)',
                color: '#86efac',
                fontSize: '10.5px',
                fontWeight: 800,
                padding: '4px 10px',
                borderRadius: '999px',
              }}
            >
              ✓ Entrega en Planta
            </span>
            <span
              style={{
                background: 'rgba(56, 189, 248, 0.14)',
                border: '1px solid rgba(56, 189, 248, 0.35)',
                color: '#7dd3fc',
                fontSize: '10.5px',
                fontWeight: 800,
                padding: '4px 10px',
                borderRadius: '999px',
              }}
            >
              🏢 Otras Compañías
            </span>
          </div>
        </div>
      );
    }

    if (pasoIdx === 5) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <div
              style={{
                background: 'rgba(16, 185, 129, 0.14)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                borderRadius: '10px',
                padding: '8px 10px',
              }}
            >
              <div style={{ fontSize: '11px', fontWeight: 900, color: '#34d399' }}>⬆ 1. ENTRADAS</div>
              <div style={{ fontSize: '10px', color: '#cbd5e1', marginTop: '2px' }}>Entregas en Receptoría</div>
            </div>
            <div
              style={{
                background: 'rgba(129, 140, 248, 0.18)',
                border: '1.5px solid #818cf8',
                borderRadius: '10px',
                padding: '8px 10px',
              }}
            >
              <div style={{ fontSize: '11px', fontWeight: 900, color: '#a5b4fc' }}>⬇ 2. SALIDAS</div>
              <div style={{ fontSize: '10px', color: '#cbd5e1', marginTop: '2px' }}>Asignadas a Compañía</div>
            </div>
          </div>
          <div
            style={{
              background: '#090d16',
              border: '1px solid #1e293b',
              borderRadius: '12px',
              padding: '7px 10px',
              display: 'flex',
              justifyContent: 'space-around',
              fontSize: '10px',
              color: '#64748b',
              fontWeight: 800,
            }}
          >
            <span>🏠 Inicio</span>
            <span
              style={{
                color: '#38bdf8',
                background: 'rgba(56, 189, 248, 0.16)',
                padding: '2px 8px',
                borderRadius: '8px',
              }}
            >
              🏢 Entregas
            </span>
            <span>📊 Reportes</span>
            <span>👤 Perfil</span>
          </div>
        </div>
      );
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
        <div
          style={{
            background: '#0f172a',
            border: '1px solid rgba(6, 182, 212, 0.45)',
            borderRadius: '12px',
            padding: '10px 12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <div>
            <div style={{ fontSize: '11.5px', fontWeight: 900, color: '#f8fafc' }}>📊 Mi Reporte Personal</div>
            <div style={{ fontSize: '10px', color: '#67e8f9' }}>Diarios • Receptorías • Relación Chofer</div>
          </div>
          <span
            className="tz-guia-pulse"
            style={{
              background: '#059669',
              color: '#ffffff',
              fontSize: '10.5px',
              fontWeight: 900,
              padding: '5px 9px',
              borderRadius: '8px',
              whiteSpace: 'nowrap',
            }}
          >
            📲 WhatsApp
          </span>
        </div>
        <div
          style={{
            background: '#090d16',
            border: '1px solid #1e293b',
            borderRadius: '12px',
            padding: '7px 10px',
            display: 'flex',
            justifyContent: 'space-around',
            fontSize: '10px',
            color: '#64748b',
            fontWeight: 800,
          }}
        >
          <span>🏠 Inicio</span>
          <span>🏢 Entregas</span>
          <span
            style={{
              color: '#22d3ee',
              background: 'rgba(6, 182, 212, 0.16)',
              padding: '2px 8px',
              borderRadius: '8px',
            }}
          >
            📊 Reportes
          </span>
          <span>👤 Perfil</span>
        </div>
      </div>
    );
  };

  return (
    <>
      <style>{`
        dialog.tz-guia-dialog {
          padding: 0;
          border: 1.5px solid #1e293b;
          border-radius: 24px;
          background: #0b1220;
          color: #f8fafc;
          width: min(460px, calc(100dvw - 24px));
          max-height: calc(100dvh - 32px);
          margin: auto;
          overflow: hidden;
          box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
          opacity: 0;
          transition-property: opacity, transform, display, overlay;
          transition-duration: 0.26s;
          transition-timing-function: ease-out;
          transition-behavior: allow-discrete;
        }
        @media (prefers-reduced-motion: no-preference) {
          dialog.tz-guia-dialog {
            transform: scale(0.94);
          }
          dialog.tz-guia-dialog[open] {
            transform: scale(1);
          }
          @starting-style {
            dialog.tz-guia-dialog[open] {
              transform: scale(0.94);
            }
          }
        }
        dialog.tz-guia-dialog[open] {
          display: flex;
          flex-direction: column;
          opacity: 1;
        }
        @starting-style {
          dialog.tz-guia-dialog[open] {
            opacity: 0;
          }
        }
        dialog.tz-guia-dialog:modal {
          overscroll-behavior: contain;
        }
        dialog.tz-guia-dialog::backdrop {
          background-color: rgba(2, 6, 23, 0);
          backdrop-filter: blur(4px);
          overflow: hidden;
          overscroll-behavior: contain;
          transition-property: background-color, display, overlay;
          transition-duration: 0.26s;
          transition-timing-function: ease-out;
          transition-behavior: allow-discrete;
        }
        dialog.tz-guia-dialog[open]::backdrop {
          background-color: rgba(2, 6, 23, 0.78);
        }
        @starting-style {
          dialog.tz-guia-dialog[open]::backdrop {
            background-color: rgba(2, 6, 23, 0);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          dialog.tz-guia-dialog,
          dialog.tz-guia-dialog::backdrop {
            transition-duration: 0.1s;
          }
          .tz-guia-pulse,
          .tz-guia-truck {
            animation: none !important;
          }
        }
        @keyframes tzGuiaPulse {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.03); }
        }
        @keyframes tzGuiaTruck {
          0% { left: 0%; }
          85% { left: calc(100% - 22px); }
          100% { left: calc(100% - 22px); }
        }
        .tz-guia-pulse {
          animation: tzGuiaPulse 1.8s ease-in-out infinite;
        }
        .tz-guia-truck {
          animation: tzGuiaTruck 2.2s ease-in-out infinite;
        }
      `}</style>
      <dialog
        ref={dialogRef}
        className="tz-guia-dialog"
        aria-labelledby={titleId}
        onCancel={(e) => {
          e.preventDefault();
          onClose();
        }}
      >
        <div style={{ height: '4px', width: '100%', background: paso.accent, transition: 'background 0.25s ease' }} />

        {/* Cabecera */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px 10px 16px',
            borderBottom: '1px solid #1e293b',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <img
              src="/icon-192.png"
              alt="TrazaLac"
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '10px',
                border: '1px solid rgba(56, 189, 248, 0.35)',
                flexShrink: 0,
              }}
            />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '10px', fontWeight: 900, color: '#38bdf8', letterSpacing: '0.6px' }}>
                GUÍA RÁPIDA DEL CHOFER
              </div>
              <div
                style={{
                  fontSize: '12px',
                  color: '#94a3b8',
                  fontWeight: 700,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {empresaNombre || 'TrazaLac'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar guía rápida"
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '10px',
              border: '1px solid #334155',
              background: '#1e293b',
              color: '#cbd5e1',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        {/* Índice Rápido por Tema (Salto directo a cualquier paso) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '10px 16px',
            borderBottom: '1px solid #1e293b',
            background: '#090d16',
            overflowX: 'auto',
          }}
        >
          {pasos.map((p, idx) => {
            const activo = idx === pasoIdx;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setPasoIdx(idx)}
                style={{
                  padding: '5px 10px',
                  borderRadius: '999px',
                  border: `1px solid ${activo ? p.accent : '#1e293b'}`,
                  background: activo ? `${p.accent}24` : '#111827',
                  color: activo ? p.accent : '#94a3b8',
                  fontSize: '11px',
                  fontWeight: 900,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  transition: 'all 0.2s ease',
                }}
              >
                {p.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Contenido scrollable */}
        <div style={{ padding: '15px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {/* Escena animada */}
          <div
            style={{
              background: 'linear-gradient(135deg, #090d16 0%, #111c33 100%)',
              border: '1px solid #1e293b',
              borderRadius: '16px',
              padding: '13px',
              minHeight: '108px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {renderEscena()}
          </div>

          <div>
            <div style={{ fontSize: '10.5px', fontWeight: 900, color: paso.accent, letterSpacing: '0.5px' }}>
              {paso.kicker}
            </div>
            <h1
              id={titleId}
              style={{ margin: '4px 0 4px 0', fontSize: '17.5px', fontWeight: 900, color: '#f8fafc', lineHeight: 1.25 }}
            >
              {paso.titulo}
            </h1>
            <p style={{ margin: 0, fontSize: '12px', color: '#94a3b8', lineHeight: 1.4 }}>{paso.subtitulo}</p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {paso.bullets.map((b, i) => (
              <div
                key={i}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '8px',
                  background: 'rgba(30, 41, 59, 0.55)',
                  border: '1px solid rgba(51, 65, 85, 0.7)',
                  borderRadius: '11px',
                  padding: '9px 11px',
                }}
              >
                <span
                  style={{
                    width: '18px',
                    height: '18px',
                    borderRadius: '999px',
                    background: `${paso.accent}26`,
                    color: paso.accent,
                    fontSize: '10px',
                    fontWeight: 900,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    marginTop: '1px',
                  }}
                >
                  {i + 1}
                </span>
                <span style={{ fontSize: '12px', color: '#e2e8f0', lineHeight: 1.4 }}>{b}</span>
              </div>
            ))}
          </div>

          <div
            style={{
              background: 'rgba(56, 189, 248, 0.1)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              borderRadius: '11px',
              padding: '9px 11px',
              fontSize: '11.5px',
              color: '#bae6fd',
              lineHeight: 1.4,
            }}
          >
            <strong style={{ color: '#38bdf8' }}>💡 Consejo:</strong> {paso.tip}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 16px 15px 16px',
            borderTop: '1px solid #1e293b',
            background: '#090d16',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}>
            {pasos.map((p, idx) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPasoIdx(idx)}
                aria-label={`Ir al paso ${idx + 1}: ${p.shortLabel}`}
                style={{
                  height: '6px',
                  width: idx === pasoIdx ? '22px' : '6px',
                  borderRadius: '999px',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  background: idx === pasoIdx ? paso.accent : '#334155',
                  transition: 'all 0.25s ease',
                }}
              />
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
            <button
              type="button"
              onClick={() => (esPrimero ? onClose() : setPasoIdx((i) => Math.max(0, i - 1)))}
              style={{
                background: '#1e293b',
                color: '#cbd5e1',
                border: '1px solid #334155',
                borderRadius: '12px',
                padding: '10px 14px',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {esPrimero ? 'Omitir' : '← Anterior'}
            </button>
            <button
              type="button"
              autoFocus
              onClick={() => (esUltimo ? onClose() : setPasoIdx((i) => Math.min(pasos.length - 1, i + 1)))}
              style={{
                flex: 1,
                background: paso.accent,
                color: '#090d16',
                border: 'none',
                borderRadius: '12px',
                padding: '10px 16px',
                fontSize: '13px',
                fontWeight: 900,
                cursor: 'pointer',
              }}
            >
              {esUltimo ? '¡Entendido, a trabajar!' : 'Siguiente →'}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
};
