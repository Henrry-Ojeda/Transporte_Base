import React, { useEffect, useRef } from 'react';

interface Props {
  open: boolean;
  gpsActivoEnRuta: boolean;
  rolRequiereGps?: boolean;
  ticketActivoId?: number | null;
  fechaAceptacion?: string | null;
  requiereAceptacion?: boolean;
  onAceptar: () => void;
  onClose: () => void;
}

export const PoliticaGpsPrivacidadPwaModal: React.FC<Props> = ({
  open,
  gpsActivoEnRuta,
  rolRequiereGps = true,
  ticketActivoId,
  fechaAceptacion,
  requiereAceptacion = false,
  onAceptar,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        if (requiereAceptacion) {
          e.preventDefault();
        } else {
          onClose();
        }
      }}
      style={{
        width: 'min(94vw, 440px)',
        maxHeight: '90dvh',
        padding: 0,
        border: '1px solid #cbd5e1',
        borderRadius: '20px',
        background: '#ffffff',
        color: '#0f172a',
        boxShadow: '0 24px 60px rgba(15, 23, 42, 0.35)',
        overflow: 'hidden',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', maxHeight: '90dvh' }}>
        {/* Header */}
        <div
          style={{
            background: 'linear-gradient(135deg, #090d16 0%, #0f172a 100%)',
            color: '#ffffff',
            padding: '18px 18px 16px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '10px',
          }}
        >
          <div>
            <div style={{ fontSize: '10.5px', fontWeight: 900, color: '#34d399', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
              🛡️ Privacidad para Teléfono Personal
            </div>
            <h2 style={{ fontSize: '17px', fontWeight: 900, margin: '4px 0 0', lineHeight: 1.25 }}>
              Política de Seguridad y Uso de GPS
            </h2>
          </div>
          {!requiereAceptacion && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              style={{
                background: 'rgba(255,255,255,0.12)',
                border: 'none',
                color: '#ffffff',
                borderRadius: '10px',
                width: '32px',
                height: '32px',
                fontWeight: 900,
                cursor: 'pointer',
              }}
            >
              ✕
            </button>
          )}
        </div>

        {/* Estado en vivo */}
        <div
          style={{
            padding: '10px 16px',
            background: gpsActivoEnRuta ? '#ecfdf5' : '#f1f5f9',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <span style={{ fontSize: '12px', fontWeight: 800, color: gpsActivoEnRuta ? '#065f46' : '#334155' }}>
            {!rolRequiereGps
              ? '🛡️ GPS NO REQUERIDO · Tu rol no usa rastreo GPS'
              : gpsActivoEnRuta
              ? `📍 GPS ACTIVO · Solo Ticket #${ticketActivoId || 'en curso'}`
              : '🛡️ GPS APAGADO · Sin rastreo activo'}
          </span>
          <span
            style={{
              fontSize: '10px',
              fontWeight: 900,
              padding: '3px 8px',
              borderRadius: '999px',
              background: gpsActivoEnRuta ? '#10b981' : '#64748b',
              color: '#ffffff',
            }}
          >
            {!rolRequiereGps ? 'NO OBLIGADO' : gpsActivoEnRuta ? 'EN RUTA' : 'INACTIVO'}
          </span>
        </div>

        {/* Cuerpo */}
        <div style={{ padding: '16px 18px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '11px' }}>
          <p style={{ margin: 0, fontSize: '13px', color: '#334155', lineHeight: 1.5 }}>
            Si usas tu <strong>teléfono personal</strong> para trabajar con TrazaLac, tu vida privada está 100% protegida bajo estas 4 garantías:
          </p>

          {[
            {
              icon: '👥',
              title: 'Aplica solo a Chofer y Administrador',
              desc: 'El GPS se activa únicamente para roles de Chofer (en ruta activa) y Administrador (fijar fincas y supervisión). Para el resto de roles (Receptoría, Taller y otros operadores), el GPS no es obligatorio ni se solicita.',
              bg: '#f5f3ff',
              border: '#ddd6fe',
            },
            {
              icon: '🚛',
              title: 'Obligatorio solo durante la ruta de trabajo',
              desc: 'El GPS se activa únicamente cuando tienes un ticket de recolección abierto y en curso.',
              bg: '#eff6ff',
              border: '#bfdbfe',
            },
            {
              icon: '🛑',
              title: 'Apagado automático al finalizar',
              desc: 'En cuanto envías el ticket a Receptoría/Compañía, lo cierras o lo eliminas, el GPS deja de rastrear automáticamente.',
              bg: '#ecfdf5',
              border: '#a7f3d0',
            },
            {
              icon: '🏠',
              title: 'Cero registro fuera del trabajo',
              desc: 'Nunca se registra ninguna dirección ni coordenada de tu casa, descansos o fines de semana. Además, el servidor bloquea cualquier punto si no hay un ticket abierto.',
              bg: '#f8fafc',
              border: '#cbd5e1',
            },
            {
              icon: '🔒',
              title: 'Uso exclusivo operativo',
              desc: 'Las coordenadas de ruta solo sirven para validar entregas en fincas, seguridad de la unidad y trazabilidad de la empresa. Nunca se venden ni comparten con terceros.',
              bg: '#fefce8',
              border: '#fde68a',
            },
          ].map((item, idx) => (
            <div
              key={idx}
              style={{
                background: item.bg,
                border: `1px solid ${item.border}`,
                borderRadius: '13px',
                padding: '11px 12px',
                display: 'flex',
                gap: '10px',
                alignItems: 'flex-start',
              }}
            >
              <span style={{ fontSize: '18px', lineHeight: 1.1 }}>{item.icon}</span>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 900, color: '#0f172a' }}>{item.title}</div>
                <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px', lineHeight: 1.4 }}>{item.desc}</div>
              </div>
            </div>
          ))}

          {fechaAceptacion && (
            <div style={{ fontSize: '11px', color: '#047857', fontWeight: 700, textAlign: 'center', paddingTop: '2px' }}>
              ✓ Política aceptada el {fechaAceptacion}
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{ padding: '12px 18px 16px', borderTop: '1px solid #e2e8f0', background: '#f8fafc' }}>
          <button
            type="button"
            onClick={onAceptar}
            style={{
              width: '100%',
              padding: '13px',
              borderRadius: '13px',
              border: 'none',
              background: '#059669',
              color: '#ffffff',
              fontSize: '14px',
              fontWeight: 900,
              cursor: 'pointer',
            }}
          >
            {requiereAceptacion ? '✓ Entendido y Acepto la Política GPS' : '✓ Entendido'}
          </button>
        </div>
      </div>
    </dialog>
  );
};
