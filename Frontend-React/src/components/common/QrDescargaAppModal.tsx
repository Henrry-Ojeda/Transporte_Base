import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { QrCode, Copy, Check, ExternalLink, X, Smartphone, Globe } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { apiClient } from '@/api/client';

interface QrDescargaAppModalProps {
  open: boolean;
  onClose: () => void;
}

const getOrigin = () =>
  typeof window !== 'undefined' && window.location.origin ? window.location.origin : '';

/**
 * Determina dinámicamente si el tenant actual tiene habilitado el módulo de App Móvil (Cero Hardcodeo).
 */
export const tieneModuloAppMovil = (modulosExternos?: string[] | null): boolean => {
  try {
    if (Array.isArray(modulosExternos) && modulosExternos.length > 0) {
      return modulosExternos.some((m) => String(m || '').toUpperCase() === 'MOD_APP_MOVIL');
    }
    return useAuthStore.getState().hasTenantModule('MOD_APP_MOVIL');
  } catch {
    return false;
  }
};

export const QrDescargaAppModal: React.FC<QrDescargaAppModalProps> = ({ open, onClose }) => {
  const [modoApp, setModoApp] = useState<'PWA' | 'EXPO'>('PWA');
  const [copiado, setCopiado] = useState(false);
  const [apkVersion, setApkVersion] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    fetch(`/downloads/app-version.json?t=${Date.now()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.version) {
          const clean = String(data.version).trim();
          setApkVersion(clean.startsWith('v') ? clean : `v${clean}`);
        }
      })
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  const versionLabel = apkVersion || 'Android';

  const origin = getOrigin();
  const urlPwa = `${origin}/movil`;
  const urlExpo = `${origin}/descargar-app`;
  const urlEfectiva = modoApp === 'PWA' ? urlPwa : urlExpo;
  const qrImgUrl = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=10&data=${encodeURIComponent(urlEfectiva)}`;

  const handleCopiar = async () => {
    try {
      await navigator.clipboard.writeText(urlEfectiva);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {}
  };

  return createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: '#ffffff',
          borderRadius: '20px',
          width: '100%',
          maxWidth: '410px',
          overflow: 'hidden',
          boxShadow: '0 24px 48px rgba(0,0,0,0.35)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            background: modoApp === 'PWA'
              ? 'linear-gradient(135deg, #065f46 0%, #059669 100%)'
              : 'linear-gradient(135deg, #1e3a8a 0%, #2563eb 100%)',
            padding: '16px 20px',
            color: '#ffffff',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {modoApp === 'PWA' ? <Globe size={20} /> : <Smartphone size={20} />}
            <div>
              <div style={{ fontSize: '15px', fontWeight: 900 }}>
                {modoApp === 'PWA' ? 'App Web PWA (En Uso Actual)' : `App Nativa Android (${versionLabel})`}
              </div>
              <div style={{ fontSize: '11px', opacity: 0.9 }}>
                {useAuthStore.getState().user?.empresaNombre || 'TrazaLac'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'rgba(255,255,255,0.2)',
              border: 'none',
              borderRadius: '8px',
              width: '32px',
              height: '32px',
              color: '#ffffff',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Selector separado: PWA (En Uso) vs Expo APK (Próxima Implementación) */}
        <div style={{ padding: '14px 20px 0 20px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          <button
            type="button"
            onClick={() => { setModoApp('PWA'); setCopiado(false); }}
            style={{
              padding: '9px 8px',
              borderRadius: '10px',
              border: modoApp === 'PWA' ? '2px solid #059669' : '1px solid #cbd5e1',
              background: modoApp === 'PWA' ? '#ecfdf5' : '#f8fafc',
              color: modoApp === 'PWA' ? '#047857' : '#64748b',
              fontWeight: 800,
              fontSize: '11.5px',
              cursor: 'pointer',
            }}
          >
            🌐 PWA (En Uso)
          </button>
          <button
            type="button"
            onClick={() => { setModoApp('EXPO'); setCopiado(false); }}
            style={{
              padding: '9px 8px',
              borderRadius: '10px',
              border: modoApp === 'EXPO' ? '2px solid #2563eb' : '1px solid #cbd5e1',
              background: modoApp === 'EXPO' ? '#eff6ff' : '#f8fafc',
              color: modoApp === 'EXPO' ? '#1d4ed8' : '#64748b',
              fontWeight: 800,
              fontSize: '11.5px',
              cursor: 'pointer',
            }}
          >
            📱 Expo APK ({versionLabel})
          </button>
        </div>

        <div style={{ padding: '16px 20px 20px 20px', textAlign: 'center' }}>
          <div
            style={{
              display: 'inline-block',
              padding: '12px',
              borderRadius: '16px',
              border: '2px solid #e2e8f0',
              background: '#ffffff',
              boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
            }}
          >
            <img
              src={qrImgUrl}
              alt={modoApp === 'PWA' ? 'QR App PWA' : 'QR App Nativa Expo'}
              style={{ width: '200px', height: '200px', display: 'block', borderRadius: '8px' }}
            />
          </div>

          <p style={{ fontSize: '12px', color: '#475569', marginTop: '10px', marginBottom: '12px', lineHeight: 1.4 }}>
            {modoApp === 'PWA'
              ? 'App Web PWA actualmente en producción. Escanea para abrir directamente desde Chrome y añadir a pantalla de inicio.'
              : `App Nativa Android TrazaLac (${versionLabel}) con SQLite Offline-First, GPS y sincronización automática. Escanea para descargar el APK oficial.`}
          </p>

          <div
            style={{
              textAlign: 'left',
              marginBottom: '12px',
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '10px',
              padding: '8px 10px',
              fontSize: '11.5px',
              color: '#0f172a',
              wordBreak: 'break-all',
              fontWeight: 700,
            }}
          >
            <QrCode size={12} style={{ display: 'inline', marginRight: '5px', color: '#2563eb' }} />
            {urlEfectiva}
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              onClick={handleCopiar}
              style={{
                flex: 1,
                height: '40px',
                borderRadius: '10px',
                border: '1.5px solid #cbd5e1',
                background: '#f8fafc',
                color: '#1e293b',
                fontWeight: 700,
                fontSize: '12.5px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              }}
            >
              {copiado ? <Check size={14} color="#059669" /> : <Copy size={14} />}
              <span>{copiado ? '¡Copiado!' : 'Copiar Link'}</span>
            </button>
            <a
              href={urlEfectiva}
              target={modoApp === 'PWA' ? '_self' : '_blank'}
              rel="noreferrer"
              onClick={() => {
                apiClient
                  .post('/telemetria/evento', {
                    tipoEvento: modoApp === 'PWA' ? 'APERTURA_PWA' : 'DESCARGA_APK',
                    appOrigen: modoApp === 'PWA' ? 'PWA' : 'EXPO_APK',
                    versionApp: modoApp === 'PWA' ? 'PWA' : versionLabel,
                    rutaDestino: urlEfectiva,
                    dominio: typeof window !== 'undefined' ? window.location.host : undefined,
                    detalle: `Clic desde Modal QR (${modoApp})`,
                  })
                  .catch(() => {});
              }}
              style={{
                flex: 1,
                height: '40px',
                borderRadius: '10px',
                background: modoApp === 'PWA'
                  ? 'linear-gradient(135deg, #059669, #10b981)'
                  : 'linear-gradient(135deg, #1d4ed8, #2563eb)',
                color: '#ffffff',
                fontWeight: 800,
                fontSize: '12.5px',
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              }}
            >
              <ExternalLink size={14} />
              <span>{modoApp === 'PWA' ? 'Abrir PWA' : 'Ir a Descarga'}</span>
            </a>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
