import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Smartphone, Download, Copy, Check, ShieldCheck, FolderDown, Globe, ExternalLink, ArrowLeft } from 'lucide-react';
import { authApi } from '@/api/auth.api';
import { apiClient } from '@/api/client';

const APK_URL = '/downloads/trazalac-app-movil.apk';
const APK_FILENAME = 'trazalac-app-movil.apk';
const VERSION_MANIFEST_URL = '/downloads/app-version.json';
const PWA_PATH = '/movil';

const registrarEventoTrafico = (
  tipoEvento: string,
  appOrigen: string,
  rutaDestino: string,
  versionLabel: string,
  detalle?: string
) => {
  apiClient
    .post('/telemetria/evento', {
      tipoEvento,
      appOrigen,
      versionApp: appOrigen === 'EXPO_APK' ? versionLabel : 'PWA',
      rutaDestino,
      dominio: typeof window !== 'undefined' ? window.location.host : undefined,
      detalle,
    })
    .catch(() => {});
};

const getOrigin = () =>
  typeof window !== 'undefined' && window.location.origin ? window.location.origin : '';

export const DescargarAppPage: React.FC = () => {
  const [copiadoTipo, setCopiadoTipo] = useState<'PWA' | 'EXPO' | null>(null);
  const [empresaNombre, setEmpresaNombre] = useState('TrazaLac');
  const [empresaLogo, setEmpresaLogo] = useState<string | null>(null);
  const [apkVersion, setApkVersion] = useState<string>('');
  const [apkNotas, setApkNotas] = useState<string>('');
  const esIOS =
    typeof navigator !== 'undefined' &&
    (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  useEffect(() => {
    authApi
      .getTenantInfo()
      .then((info) => {
        if (info?.nombre) setEmpresaNombre(info.nombre);
        if (info?.logoUrl) setEmpresaLogo(info.logoUrl);
      })
      .catch(() => {});

    fetch(`${VERSION_MANIFEST_URL}?t=${Date.now()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.version) {
          const clean = String(data.version).trim();
          setApkVersion(clean.startsWith('v') ? clean : `v${clean}`);
        }
        if (data?.notas) setApkNotas(String(data.notas));
      })
      .catch(() => {});
  }, []);

  const versionBadge = apkVersion || 'Última versión';

  const handleCopiar = async (tipo: 'PWA' | 'EXPO') => {
    const url = tipo === 'PWA' ? `${getOrigin()}${PWA_PATH}` : `${getOrigin()}${APK_URL}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiadoTipo(tipo);
      setTimeout(() => setCopiadoTipo(null), 2500);
    } catch {}
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#f1f5f9',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      <div style={{ width: '100%', maxWidth: '460px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {/* Encabezado Carbono Fleet Pro + Ícono oficial TrazaLac 3C */}
        <div
          style={{
            background: 'linear-gradient(135deg, #090d16 0%, #1e293b 100%)',
            borderRadius: '20px',
            padding: '20px',
            color: '#ffffff',
            textAlign: 'center',
            borderTop: '3px solid #38bdf8',
          }}
        >
          <div style={{ position: 'relative', width: '64px', height: '64px', margin: '0 auto 10px auto' }}>
            <img
              src="/icon-192.png"
              alt="TrazaLac"
              style={{
                width: '64px',
                height: '64px',
                borderRadius: '16px',
                display: 'block',
                objectFit: 'cover',
                border: '1.5px solid rgba(56, 189, 248, 0.45)',
                boxShadow: '0 8px 20px rgba(0,0,0,0.35)',
              }}
            />
            {empresaLogo && (
              <div
                style={{
                  position: 'absolute',
                  bottom: '-5px',
                  right: '-5px',
                  width: '26px',
                  height: '26px',
                  borderRadius: '8px',
                  background: '#ffffff',
                  padding: '3px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 3px 8px rgba(0,0,0,0.3)',
                }}
              >
                <img src={empresaLogo} alt={empresaNombre} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              </div>
            )}
          </div>
          <h1 style={{ margin: 0, fontSize: '20px', fontWeight: 900 }}>{empresaNombre}</h1>
          <p style={{ margin: '4px 0 0 0', fontSize: '12.5px', color: '#cbd5e1' }}>
            Centro Oficial de Aplicaciones Móviles • TrazaLac
          </p>
        </div>

        {/* OPCIÓN 1: APP WEB PWA (IDEAL PARA IPHONE / SAFARI Y ACCESO INMEDIATO) */}
        <div
          style={{
            background: '#ffffff',
            borderRadius: '20px',
            border: '2px solid #10b981',
            boxShadow: '0 8px 24px rgba(16, 185, 129, 0.12)',
            padding: '20px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Globe size={20} color="#059669" />
              <span style={{ fontSize: '15.5px', fontWeight: 900, color: '#0f172a' }}>
                {esIOS ? 'App TrazaLac para iPhone (PWA)' : 'App Web PWA (iPhone / Web)'}
              </span>
            </div>
            <span
              style={{
                background: '#dcfce7',
                color: '#15803d',
                fontSize: '10.5px',
                fontWeight: 900,
                padding: '3px 9px',
                borderRadius: '999px',
              }}
            >
              {esIOS ? '🍎 RECOMENDADO IPHONE' : '✅ IPHONE & WEB'}
            </span>
          </div>
          <p style={{ margin: '0 0 12px 0', fontSize: '12.5px', color: '#475569', lineHeight: 1.45 }}>
            {esIOS
              ? 'En iPhone (iOS) no se instalan archivos .apk. Instala TrazaLac con el mismo diseño, ícono y guía rápida directo desde Safari:'
              : 'Mismo diseño Carbono Fleet Pro, ícono TrazaLac y Guía Rápida que la app Android. Ideal para iPhone (Safari) o acceso sin APK.'}
          </p>

          {esIOS && (
            <div
              style={{
                background: '#f0fdf4',
                border: '1px solid #bbf7d0',
                borderRadius: '12px',
                padding: '10px 12px',
                marginBottom: '12px',
                fontSize: '12px',
                color: '#166534',
                lineHeight: 1.5,
              }}
            >
              <div style={{ fontWeight: 900, marginBottom: '4px' }}>📲 Cómo instalar en iPhone en 3 pasos:</div>
              <div>1. Toca el botón verde <strong>"Abrir App TrazaLac (/movil)"</strong> abajo en <strong>Safari</strong>.</div>
              <div>2. Toca el ícono <strong>Compartir</strong> (cuadrado con flecha hacia arriba).</div>
              <div>3. Elige <strong>"Agregar a pantalla de inicio"</strong> y toca <strong>Agregar</strong>.</div>
            </div>
          )}

          <a
            href={PWA_PATH}
            onClick={() => registrarEventoTrafico('APERTURA_PWA', 'PWA', PWA_PATH, 'PWA', 'Apertura desde Centro de Apps')}
            style={{
              width: '100%',
              height: '46px',
              borderRadius: '12px',
              background: 'linear-gradient(135deg, #059669, #10b981)',
              color: '#ffffff',
              fontWeight: 900,
              fontSize: '14px',
              textDecoration: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
            }}
          >
            <ExternalLink size={16} />
            <span>Abrir App PWA (/movil)</span>
          </a>

          <button
            type="button"
            onClick={() => handleCopiar('PWA')}
            style={{
              width: '100%',
              height: '38px',
              marginTop: '8px',
              borderRadius: '10px',
              border: '1.5px solid #cbd5e1',
              background: '#f8fafc',
              color: '#334155',
              fontWeight: 700,
              fontSize: '12.5px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
            }}
          >
            {copiadoTipo === 'PWA' ? <Check size={14} color="#059669" /> : <Copy size={14} />}
            <span>{copiadoTipo === 'PWA' ? '¡Enlace PWA copiado!' : 'Copiar enlace PWA'}</span>
          </button>
        </div>

        {/* OPCIÓN 2: APP NATIVA EXPO ANDROID (VERSIÓN DINÁMICA DESDE app-version.json) */}
        <div
          style={{
            background: '#ffffff',
            borderRadius: '20px',
            border: '1.5px solid #93c5fd',
            boxShadow: '0 8px 24px rgba(37, 99, 235, 0.08)',
            padding: '20px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Smartphone size={20} color="#2563eb" />
              <span style={{ fontSize: '15.5px', fontWeight: 900, color: '#0f172a' }}>App Nativa Android (APK)</span>
            </div>
            <span
              style={{
                background: '#eff6ff',
                color: '#1d4ed8',
                fontSize: '10.5px',
                fontWeight: 900,
                padding: '3px 9px',
                borderRadius: '999px',
                border: '1px solid #bfdbfe',
              }}
            >
              ✅ OFICIAL • {versionBadge}
            </span>
          </div>

          {esIOS && (
            <div
              style={{
                background: '#fffbeb',
                border: '1px solid #fde68a',
                borderRadius: '10px',
                padding: '8px 10px',
                marginBottom: '10px',
                fontSize: '11.5px',
                color: '#92400e',
                fontWeight: 700,
              }}
            >
              ⚠️ Estás en iPhone (iOS): este archivo <strong>.apk</strong> es exclusivo para Android. Usa la opción verde de arriba para instalar en iPhone.
            </div>
          )}

          <div
            style={{
              background: '#f0f9ff',
              border: '1px solid #bae6fd',
              borderRadius: '12px',
              padding: '10px 12px',
              fontSize: '12px',
              color: '#0369a1',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              marginBottom: '14px',
            }}
          >
            <ShieldCheck size={18} style={{ flexShrink: 0 }} />
            <span>
              {apkNotas ||
                'App Nativa Android TrazaLac con SQLite Offline-First, GPS en ruta, fotos y sincronización automática.'}
            </span>
          </div>

          <a
            href={APK_URL}
            download={APK_FILENAME}
            onClick={() =>
              registrarEventoTrafico(
                'DESCARGA_APK',
                'EXPO_APK',
                APK_URL,
                versionBadge,
                `Descarga APK ${versionBadge} desde /descargar-app`
              )
            }
            style={{
              width: '100%',
              height: '46px',
              borderRadius: '12px',
              background: 'linear-gradient(135deg, #1d4ed8, #2563eb)',
              color: '#ffffff',
              fontWeight: 900,
              fontSize: '14px',
              textDecoration: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
            }}
          >
            <Download size={16} />
            <span>Descargar APK TrazaLac ({versionBadge})</span>
          </a>

          <button
            type="button"
            onClick={() => handleCopiar('EXPO')}
            style={{
              width: '100%',
              height: '38px',
              marginTop: '8px',
              borderRadius: '10px',
              border: '1.5px solid #cbd5e1',
              background: '#f8fafc',
              color: '#334155',
              fontWeight: 700,
              fontSize: '12.5px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
            }}
          >
            {copiadoTipo === 'EXPO' ? <Check size={14} color="#059669" /> : <Copy size={14} />}
            <span>{copiadoTipo === 'EXPO' ? '¡Enlace APK copiado!' : 'Copiar enlace directo del APK'}</span>
          </button>

          <div
            style={{
              marginTop: '14px',
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '10px 12px',
              fontSize: '11.5px',
              color: '#475569',
              lineHeight: 1.5,
            }}
          >
            <div style={{ fontWeight: 800, color: '#0f172a', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <FolderDown size={14} color="#2563eb" />
              <span>Cómo instalar el APK en Android:</span>
            </div>
            1. Abre <b>Mis Archivos / Descargas</b> en tu teléfono.
            <br />
            2. Toca <b>trazalac-app-movil.apk</b> e instala (acepta Cámara, Fotos y GPS).
          </div>
        </div>

        <div style={{ textAlign: 'center', marginTop: '4px' }}>
          <Link
            to="/login"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12.5px',
              fontWeight: 700,
              color: '#475569',
              textDecoration: 'none',
            }}
          >
            <ArrowLeft size={14} />
            <span>Ir al inicio de sesión</span>
          </Link>
        </div>
      </div>
    </div>
  );
};

export default DescargarAppPage;
