import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { User, Lock, Eye, EyeOff, LogIn, AlertTriangle, Loader2, Hash, Smartphone, KeyRound, QrCode } from 'lucide-react';
import { QrDescargaAppModal, tieneModuloAppMovil } from '@/components/common/QrDescargaAppModal';
import { useAuthStore } from '@/stores/authStore';
import { useThemeStore } from '@/stores/themeStore';
import { authApi } from '@/api/auth.api';
import { isTokenExpired, AUTH_TOKEN_KEY } from '@/api/client';
import { getAuthToken, isMobileDevice } from '@/utils/webSessionGuard';
import { updateAppIcon } from '@/utils/pwaIcons';

function getTituloEmpresaLogin(nombreRaw?: string | null): {
  eyebrow: string;
  empresaDisplay: string | null;
  tituloCompleto: string;
} {
  const raw = String(nombreRaw || '').trim();
  const esGenerico =
    !raw ||
    /^sistema\s+(de\s+)?transporte(\s+v\d+)?(\s*\(.*\))?$/i.test(raw) ||
    /^trazalac$/i.test(raw) ||
    /producto\s+base|demo/i.test(raw);

  if (esGenerico) {
    return {
      eyebrow: 'SISTEMA DE TRANSPORTE',
      empresaDisplay: null,
      tituloCompleto: 'Sistema de Transporte',
    };
  }

  const limpio = raw
    .replace(/^sistema\s+de\s+transporte\s+/i, '')
    .replace(/^transporte\s+/i, '')
    .trim();

  const finalEmpresa = limpio || raw;
  return {
    eyebrow: 'SISTEMA DE TRANSPORTE',
    empresaDisplay: finalEmpresa,
    tituloCompleto: `Sistema de Transporte ${finalEmpresa}`,
  };
}

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { login, sessionExpiredMessage, clearExpiredMessage, isAuthenticated } = useAuthStore();
  const { theme, toggleTheme } = useThemeStore();

  const defaultNombre = 'Sistema de Transporte';

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [modalQrApp, setModalQrApp] = useState(false);
  const [mostrarQrApp, setMostrarQrApp] = useState<boolean>(() => tieneModuloAppMovil());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [empresaNombre, setEmpresaNombre] = useState<string>(defaultNombre);
  const [empresaLogo, setEmpresaLogo] = useState<string | null>(null);
  const [modoAcceso, setModoAcceso] = useState<'credenciales' | 'codigo'>('credenciales');
  const [codigoInput, setCodigoInput] = useState('');
  const [vinculando, setVinculando] = useState(false);
  const [requiere2FA, setRequiere2FA] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const isDark = theme === 'dark';

  // Resolución 100% dinámica de la empresa desde SaaS Master (cero datos duros)
  useEffect(() => {
    let mounted = true;
    if (typeof window !== 'undefined') {
      const host = window.location.hostname.toLowerCase();
      if (host && !host.includes('localhost') && host !== '127.0.0.1') {
        const stored = localStorage.getItem('movil_tenant_domain');
        if (stored && stored !== host) {
          localStorage.removeItem('movil_tenant_domain');
          localStorage.removeItem('movil_tenant_empresa');
        }
      }
    }

    authApi.getTenantInfo()
      .then((info: any) => {
        if (!mounted) return;
        if (info?.nombre) {
          setEmpresaNombre(info.nombre);
          updateAppIcon(info.logoUrl, info.nombre);
        }
        if (info?.logoUrl) {
          setEmpresaLogo(info.logoUrl);
        }
        const mods = info?.modulos ?? info?.modulosHabilitados ?? info?.ModulosHabilitados;
        if (Array.isArray(mods)) {
          setMostrarQrApp(tieneModuloAppMovil(mods));
        }
      })
      .catch(() => {
        // En caso de que no haya conexión inicial, conserva el título base
      });
    return () => { mounted = false; };
  }, []);

  // Si ya está autenticado con credencial válida, redirigir al inicio; de lo contrario, limpiar estado
  useEffect(() => {
    const activeToken = getAuthToken();

    if (isAuthenticated && activeToken && !isTokenExpired(activeToken)) {
      navigate('/', { replace: true });
    } else if (isAuthenticated && (!activeToken || isTokenExpired(activeToken))) {
      // Estado desfasado: corregir inmediatamente a no autenticado para permitir login
      useAuthStore.getState().logout();
    }
  }, [isAuthenticated, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) {
      setError('Por favor ingresa usuario y contraseña.');
      return;
    }

    if (requiere2FA && totpCode.trim().length !== 6) {
      setError('Ingresa el código de 6 dígitos de Google Authenticator.');
      return;
    }

    setLoading(true);
    setError(null);
    clearExpiredMessage();

    try {
      const response = await authApi.login({
        username: username.trim(),
        password: password.trim(),
        ...(requiere2FA ? { totpCode: totpCode.trim() } : {}),
      });

      if (response.requires2FA) {
        setRequiere2FA(true);
        setTotpCode('');
        setLoading(false);
        return;
      }

      setRequiere2FA(false);
      setTotpCode('');

      login(response.token, {
        id: response.id,
        username: response.username,
        nombreCompleto: response.nombreCompleto,
        rol: response.rol,
        esSuperAdmin: response.esSuperAdmin === true,
        permisos: Array.isArray(response.permisos) ? response.permisos : [],
        modulosHabilitados: response.modulosHabilitados,
        empresaCodigo: response.empresaCodigo,
        empresaNombre: response.empresaNombre,
      });

      // Solo persistir movil_device_info en localStorage en dispositivos móviles (teléfono/tablet).
      // En PC/laptop de escritorio JAMÁS guardamos tokens en localStorage para que la sesión muera al reiniciar.
      const permisosArr = Array.isArray(response.permisos) ? response.permisos : [];
      const esPerfilMovil =
        isMobileDevice() &&
        (Number((response as any).camionId || 0) > 0 ||
          permisosArr.some((p: string) => String(p).toUpperCase().includes('MOVIL')) ||
          (response.rol || '').toUpperCase().includes('CHOFER') ||
          (response.rol || '').toUpperCase().includes('CONDUCTOR'));
      if (esPerfilMovil) {
        const dispData = {
          token: response.token,
          empresaCodigo: response.empresaCodigo,
          empresaNombre: response.empresaNombre || empresaNombre,
          id: response.id,
          username: response.username,
          nombreCompleto: response.nombreCompleto,
          rol: response.rol,
          permisos: permisosArr,
          camionId: (response as any).camionId,
          placaCamion: (response as any).placaCamion,
          modulosHabilitados: response.modulosHabilitados || [],
        };
        localStorage.setItem('movil_device_info', JSON.stringify(dispData));
      }

      // Redirigir a la ruta original o al dashboard
      const from = (location.state as any)?.from?.pathname || '/';
      navigate(from, { replace: true });
    } catch (err: any) {
      console.error('Error al iniciar sesión:', err);
      setError(err?.response?.data?.message || err?.message || 'Usuario o contraseña incorrectos. Verifica tus credenciales.');
    } finally {
      setLoading(false);
    }
  };

  const handleVincularCodigo = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = codigoInput.replace(/\D/g, '').trim();
    if (clean.length < 6) {
      setError('El código de verificación debe contener 6 dígitos numéricos');
      return;
    }

    setVinculando(true);
    setError(null);
    clearExpiredMessage();

    try {
      const res = await authApi.vincularDispositivo({
        codigo: clean,
        deviceInfo: `${navigator.userAgent} (${navigator.platform})`,
      });

      const nuevoNombreEmpresa = res.empresaNombre || empresaNombre;
      const dispData = {
        token: res.token,
        empresaCodigo: res.empresaCodigo,
        empresaNombre: nuevoNombreEmpresa,
        id: res.id,
        username: res.username,
        nombreCompleto: res.nombreCompleto,
        rol: res.rol,
        permisos: res.permisos || [],
        camionId: res.camionId,
        placaCamion: res.placaCamion,
        modulosHabilitados: res.modulosHabilitados || [],
      };

      localStorage.setItem('movil_device_info', JSON.stringify(dispData));
      localStorage.setItem(AUTH_TOKEN_KEY, res.token);
      localStorage.setItem('token', res.token);

      login(res.token, {
        id: res.id,
        username: res.username,
        nombreCompleto: res.nombreCompleto,
        rol: res.rol,
        esSuperAdmin: (res as any).esSuperAdmin === true,
        permisos: Array.isArray(res.permisos) ? res.permisos : [],
        modulosHabilitados: res.modulosHabilitados,
        empresaCodigo: res.empresaCodigo,
        empresaNombre: nuevoNombreEmpresa,
      });

      navigate('/movil', { replace: true });
    } catch (err: any) {
      console.error('Error al vincular con código:', err);
      setError(err.response?.data?.message || err.message || 'Código de verificación inválido o expirado. Consulta con tu supervisor.');
    } finally {
      setVinculando(false);
    }
  };

  const { eyebrow, empresaDisplay, tituloCompleto } = getTituloEmpresaLogin(empresaNombre);

  return (
    <div
      className="min-h-screen w-full flex flex-col items-center justify-center p-4 sm:p-6 relative overflow-hidden select-none"
      style={{
        minHeight: '100vh',
        background: isDark ? '#0b0f14' : '#f1f5f9',
        color: isDark ? '#f8fafc' : '#0f172a',
      }}
    >
      {/* Fondo sutil con cuadrícula ligera y halos Esmeralda / Dorado */}
      <div
        className="fixed inset-0 pointer-events-none"
        style={{
          backgroundImage: isDark
            ? 'linear-gradient(rgba(148,163,184,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.045) 1px, transparent 1px)'
            : 'linear-gradient(rgba(15,23,42,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(15,23,42,0.035) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        <div
          className="absolute -top-36 -left-32 w-[26rem] h-[26rem] rounded-full blur-3xl"
          style={{ background: isDark ? 'rgba(16, 185, 129, 0.14)' : 'rgba(16, 185, 129, 0.11)' }}
        />
        <div
          className="absolute -bottom-36 -right-28 w-[22rem] h-[22rem] rounded-full blur-3xl"
          style={{ background: isDark ? 'rgba(245, 158, 11, 0.10)' : 'rgba(245, 158, 11, 0.08)' }}
        />
      </div>

      {/* Botón rápido Modo Claro / Oscuro */}
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={theme === 'light' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
        style={{
          position: 'fixed',
          top: '16px',
          right: '16px',
          zIndex: 20,
          background: isDark ? 'rgba(20, 27, 36, 0.92)' : 'rgba(255, 255, 255, 0.92)',
          border: isDark ? '1px solid #22303c' : '1px solid #cbd5e1',
          color: isDark ? '#f8fafc' : '#0f172a',
          borderRadius: '999px',
          padding: '7px 14px',
          fontSize: '12px',
          fontWeight: 700,
          cursor: 'pointer',
          backdropFilter: 'blur(10px)',
          boxShadow: '0 6px 18px rgba(0,0,0,0.10)',
        }}
      >
        {theme === 'light' ? '🌙 Modo Oscuro' : '☀️ Modo Claro'}
      </button>

      {/* Tarjeta Ejecutiva Minimalista (Split limpio en Escritorio / Compacta en Móvil) */}
      <div
        className="w-full max-w-[820px] rounded-3xl shadow-2xl relative z-10 overflow-hidden grid grid-cols-1 md:grid-cols-12"
        style={{
          background: isDark ? '#141b24' : '#ffffff',
          border: isDark ? '1px solid #22303c' : '1px solid #e2e8f0',
          boxShadow: isDark
            ? '0 28px 64px -16px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(16,185,129,0.08)'
            : '0 24px 56px -16px rgba(15, 23, 42, 0.14)',
        }}
      >
        {/* Barra superior de identidad (Esmeralda ➔ Menta ➔ Dorado) */}
        <div
          className="md:col-span-12 h-[3.5px] w-full"
          style={{ background: 'linear-gradient(90deg, #10b981 0%, #34d399 58%, #f59e0b 100%)' }}
        />

        {/* PANEL IZQUIERDO DE MARCA — Limpio, aireado y centrado */}
        <div
          className="hidden md:flex md:col-span-5 flex-col items-center justify-center text-center px-8 py-12 relative overflow-hidden"
          style={{
            background: '#0b0f14',
            borderRight: isDark ? '1px solid #22303c' : '1px solid rgba(15, 23, 42, 0.08)',
          }}
        >
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              backgroundImage:
                'linear-gradient(rgba(148,163,184,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.05) 1px, transparent 1px)',
              backgroundSize: '32px 32px',
            }}
          />
          <div
            className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-56 h-56 rounded-full blur-3xl pointer-events-none"
            style={{ background: 'rgba(16, 185, 129, 0.22)' }}
          />
          <div
            className="absolute -bottom-16 right-0 w-44 h-44 rounded-full blur-3xl pointer-events-none"
            style={{ background: 'rgba(245, 158, 11, 0.14)' }}
          />

          <div className="relative z-10 flex flex-col items-center">
            <div className="relative mb-5">
              <img
                src="/icon-192.png"
                alt="TrazaLac"
                className="w-[88px] h-[88px] rounded-[22px] shadow-2xl"
                style={{
                  boxShadow: '0 16px 36px rgba(16, 185, 129, 0.30)',
                  border: '1.5px solid rgba(16, 185, 129, 0.38)',
                }}
              />
              {empresaLogo && (
                <div
                  className="absolute -bottom-2 -right-2 w-9 h-9 rounded-xl bg-white p-1 shadow-lg border border-slate-200 flex items-center justify-center overflow-hidden"
                  title={tituloCompleto}
                >
                  <img src={empresaLogo} alt={tituloCompleto} className="w-full h-full object-contain" />
                </div>
              )}
            </div>

            <div className="text-[30px] font-black tracking-tight text-white leading-none">
              Traza<span className="tz-brand-lac">Lac</span>
            </div>

            {/* Separador de marca */}
            <div
              className="w-12 h-[2px] rounded-full my-5"
              style={{ background: 'linear-gradient(90deg, #10b981, #f59e0b)' }}
            />

            {/* Identidad dinámica: SISTEMA DE TRANSPORTE + Nombre Empresa */}
            <div className="space-y-1.5 max-w-[240px]">
              <div
                className="text-[10.5px] font-extrabold uppercase tracking-[0.2em]"
                style={{ color: '#34d399' }}
              >
                {eyebrow}
              </div>
              {empresaDisplay && (
                <div className="text-[17px] font-extrabold text-white leading-snug tracking-tight">
                  {empresaDisplay}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* PANEL DERECHO DE ACCESO (Formulario enfocado y sin ruido) */}
        <div className="md:col-span-7 p-6 sm:p-10 flex flex-col justify-center">
          {/* Cabecera */}
          <div className="text-center md:text-left mb-6">
            {/* Identidad compacta visible solo en móvil */}
            <div className="flex md:hidden flex-col items-center mb-5">
              <div className="relative mb-3">
                <img
                  src="/icon-192.png"
                  alt="TrazaLac"
                  className="w-[70px] h-[70px] rounded-2xl shadow-xl"
                  style={{
                    boxShadow: '0 12px 28px rgba(16, 185, 129, 0.28)',
                    border: '1.5px solid rgba(16, 185, 129, 0.35)',
                  }}
                />
                {empresaLogo && (
                  <div className="absolute -bottom-1.5 -right-1.5 w-8 h-8 rounded-lg bg-white p-1 shadow border border-slate-200 flex items-center justify-center overflow-hidden">
                    <img src={empresaLogo} alt={tituloCompleto} className="w-full h-full object-contain" />
                  </div>
                )}
              </div>
              <div
                className="text-[10px] font-extrabold uppercase tracking-[0.18em]"
                style={{ color: isDark ? '#34d399' : '#059669' }}
              >
                {eyebrow}
              </div>
              {empresaDisplay && (
                <div
                  className="text-sm font-extrabold mt-0.5"
                  style={{ color: isDark ? '#f8fafc' : '#0f172a' }}
                >
                  {empresaDisplay}
                </div>
              )}
            </div>

            <h1
              style={{
                fontSize: '1.6rem',
                fontWeight: 900,
                color: isDark ? '#f8fafc' : '#0f172a',
                margin: 0,
                letterSpacing: '-0.025em',
              }}
            >
              Iniciar Sesión
            </h1>
            <p
              style={{
                marginTop: '0.3rem',
                color: isDark ? '#94a3b8' : '#64748b',
                fontSize: '0.84rem',
                fontWeight: 500,
              }}
            >
              Ingresa tus credenciales para continuar
            </p>

            {/* Alerta de sesión expirada */}
            {sessionExpiredMessage && (
              <div
                className="mt-4 p-3 rounded-xl text-xs font-semibold flex items-center gap-2 text-left"
                style={{
                  background: isDark ? 'rgba(245, 158, 11, 0.14)' : '#fffbeb',
                  border: isDark ? '1px solid rgba(245, 158, 11, 0.38)' : '1px solid #fde68a',
                  color: isDark ? '#fcd34d' : '#92400e',
                }}
              >
                <AlertTriangle className="w-4 h-4 flex-shrink-0 text-amber-500" />
                <span>{sessionExpiredMessage}</span>
              </div>
            )}

            {/* Alerta de error de autenticación */}
            {error && (
              <div
                className="mt-4 p-3 rounded-xl text-xs font-semibold flex items-center gap-2 text-left"
                style={{
                  background: isDark ? 'rgba(244, 63, 94, 0.14)' : '#fff1f2',
                  border: isDark ? '1px solid rgba(244, 63, 94, 0.38)' : '1px solid #fecdd3',
                  color: isDark ? '#fda4af' : '#9f1239',
                }}
              >
                <AlertTriangle className="w-4 h-4 flex-shrink-0 text-rose-500" />
                <span>{error}</span>
              </div>
            )}
          </div>

          {/* SELECTOR DE PESTAÑAS: USUARIO/CLAVE VS CÓDIGO 6 DÍGITOS */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '6px',
              background: isDark ? '#0b0f14' : '#f1f5f9',
              border: isDark ? '1px solid #22303c' : '1px solid #e2e8f0',
              padding: '4px',
              borderRadius: '14px',
              marginBottom: '1.25rem',
            }}
          >
            <button
              type="button"
              onClick={() => { setModoAcceso('credenciales'); setError(null); }}
              style={{
                padding: '9px 6px',
                borderRadius: '10px',
                border: 'none',
                background: modoAcceso === 'credenciales'
                  ? (isDark ? 'rgba(16, 185, 129, 0.18)' : '#ffffff')
                  : 'transparent',
                color: modoAcceso === 'credenciales'
                  ? (isDark ? '#34d399' : '#059669')
                  : (isDark ? '#94a3b8' : '#64748b'),
                fontWeight: 800,
                fontSize: '12.5px',
                cursor: 'pointer',
                boxShadow: modoAcceso === 'credenciales' ? '0 2px 8px rgba(0,0,0,0.10)' : 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                transition: 'all 0.2s',
              }}
            >
              <User className="w-4 h-4" />
              <span>Usuario y Clave</span>
            </button>

            <button
              type="button"
              onClick={() => { setModoAcceso('codigo'); setError(null); }}
              style={{
                padding: '9px 6px',
                borderRadius: '10px',
                border: 'none',
                background: modoAcceso === 'codigo'
                  ? (isDark ? 'rgba(245, 158, 11, 0.16)' : '#ffffff')
                  : 'transparent',
                color: modoAcceso === 'codigo'
                  ? (isDark ? '#fbbf24' : '#b45309')
                  : (isDark ? '#94a3b8' : '#64748b'),
                fontWeight: 800,
                fontSize: '12.5px',
                cursor: 'pointer',
                boxShadow: modoAcceso === 'codigo' ? '0 2px 8px rgba(0,0,0,0.10)' : 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                transition: 'all 0.2s',
              }}
            >
              <Hash className="w-4 h-4" />
              <span>Código 6 Dígitos</span>
            </button>
          </div>

          {modoAcceso === 'codigo' ? (
            /* FORMULARIO DE ACCESO POR CÓDIGO DE 6 DÍGITOS */
            <form onSubmit={handleVincularCodigo} style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
              <div style={{ textAlign: 'center', marginBottom: '0.15rem' }}>
                <div style={{ fontSize: '11px', color: isDark ? '#34d399' : '#059669', textTransform: 'uppercase', fontWeight: 800, letterSpacing: '0.8px', marginBottom: '4px' }}>
                  Acceso Móvil / Terminal
                </div>
                <p style={{ fontSize: '13px', color: isDark ? '#94a3b8' : '#64748b', margin: 0 }}>
                  Ingresa el código numérico de 6 dígitos para acceder al sistema.
                </p>
              </div>

              <div>
                <label
                  htmlFor="trazalac-codigo-6"
                  style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: isDark ? '#34d399' : '#059669', textTransform: 'uppercase', marginBottom: '0.5rem', textAlign: 'center' }}
                >
                  Código de Verificación
                </label>
                <input
                  id="trazalac-codigo-6"
                  name="one-time-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  enterKeyHint="done"
                  pattern="[0-9]*"
                  maxLength={6}
                  value={codigoInput}
                  onChange={(e) => setCodigoInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="000 000"
                  autoFocus
                  disabled={vinculando}
                  required
                  style={{
                    width: '100%',
                    height: '56px',
                    borderRadius: '0.75rem',
                    border: '2px solid #10b981',
                    backgroundColor: isDark ? '#0b0f14' : '#ecfdf5',
                    fontSize: '1.75rem',
                    fontWeight: 900,
                    letterSpacing: '8px',
                    textAlign: 'center',
                    color: isDark ? '#34d399' : '#047857',
                    outline: 'none',
                    boxShadow: '0 4px 16px rgba(16, 185, 129, 0.16)',
                  }}
                />
              </div>

              <button
                type="submit"
                disabled={vinculando || codigoInput.trim().length < 6}
                style={{
                  width: '100%',
                  marginTop: '0.25rem',
                  padding: '0.875rem 1rem',
                  borderRadius: '0.75rem',
                  border: 'none',
                  background: codigoInput.trim().length >= 6
                    ? 'linear-gradient(135deg, #10b981 0%, #059669 100%)'
                    : (isDark ? '#1e293b' : '#cbd5e1'),
                  color: '#ffffff',
                  fontSize: '0.875rem',
                  fontWeight: 800,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.5rem',
                  cursor: codigoInput.trim().length >= 6 ? 'pointer' : 'not-allowed',
                  boxShadow: codigoInput.trim().length >= 6 ? '0 10px 22px -4px rgba(16, 185, 129, 0.4)' : 'none',
                }}
              >
                {vinculando ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Verificando código...</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-5 h-5" />
                    <span>Vincular y Entrar</span>
                  </>
                )}
              </button>

              <div style={{ textAlign: 'center', marginTop: '0.15rem' }}>
                <button
                  type="button"
                  onClick={() => navigate('/movil')}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: isDark ? '#34d399' : '#059669',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    textDecoration: 'underline',
                  }}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>App Móvil PWA (En Uso Actual)</span>
                </button>
              </div>
            </form>
          ) : (
            /* FORMULARIO DE ACCESO POR CREDENCIALES (USUARIO Y CONTRASEÑA) */
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
              {/* Campo Usuario */}
              <div>
                <label
                  htmlFor="trazalac-username"
                  style={{ display: 'block', fontSize: '0.73rem', fontWeight: 800, color: isDark ? '#cbd5e1' : '#334155', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.45rem' }}
                >
                  Usuario
                </label>
                <div className="relative flex items-center">
                  <div className="absolute left-3.5 flex items-center pointer-events-none text-slate-400">
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    id="trazalac-username"
                    name="username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Nombre de usuario"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="next"
                    required
                    disabled={loading}
                    style={{
                      width: '100%',
                      paddingLeft: '2.75rem',
                      paddingRight: '1rem',
                      paddingTop: '0.8rem',
                      paddingBottom: '0.8rem',
                      borderRadius: '0.75rem',
                      border: isDark ? '1px solid #22303c' : '1px solid #cbd5e1',
                      backgroundColor: isDark ? '#0b0f14' : '#f8fafc',
                      fontSize: '0.875rem',
                      color: isDark ? '#f8fafc' : '#0f172a',
                    }}
                    className="w-full rounded-xl text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition disabled:opacity-60 font-medium"
                  />
                </div>
              </div>

              {/* Campo Contraseña */}
              <div>
                <label
                  htmlFor="trazalac-password"
                  style={{ display: 'block', fontSize: '0.73rem', fontWeight: 800, color: isDark ? '#cbd5e1' : '#334155', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.45rem' }}
                >
                  Contraseña
                </label>
                <div className="relative flex items-center">
                  <div className="absolute left-3.5 flex items-center pointer-events-none text-slate-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="trazalac-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete="current-password"
                    enterKeyHint="done"
                    required
                    disabled={loading}
                    style={{
                      width: '100%',
                      paddingLeft: '2.75rem',
                      paddingRight: '2.75rem',
                      paddingTop: '0.8rem',
                      paddingBottom: '0.8rem',
                      borderRadius: '0.75rem',
                      border: isDark ? '1px solid #22303c' : '1px solid #cbd5e1',
                      backgroundColor: isDark ? '#0b0f14' : '#f8fafc',
                      fontSize: '0.875rem',
                      color: isDark ? '#f8fafc' : '#0f172a',
                    }}
                    className="w-full rounded-xl text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition disabled:opacity-60 font-medium"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="absolute right-3 flex items-center text-slate-400 hover:text-emerald-500 transition cursor-pointer p-1 bg-transparent border-0"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {requiere2FA && (
                <div style={{ padding: '0.85rem', borderRadius: '0.75rem', border: '1px solid #10b981', backgroundColor: isDark ? 'rgba(16,185,129,0.10)' : '#ecfdf5' }}>
                  <label
                    htmlFor="trazalac-totp-code"
                    style={{ display: 'block', fontSize: '0.75rem', fontWeight: 800, color: isDark ? '#34d399' : '#047857', marginBottom: '0.4rem' }}
                  >
                    Código Google Authenticator (6 dígitos)
                  </label>
                  <input
                    id="trazalac-totp-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="000000"
                    autoFocus
                    disabled={loading}
                    required
                    style={{
                      width: '100%',
                      height: '46px',
                      borderRadius: '0.6rem',
                      border: '1.5px solid #10b981',
                      backgroundColor: isDark ? '#0b0f14' : '#ffffff',
                      fontSize: '1.35rem',
                      fontWeight: 900,
                      letterSpacing: '6px',
                      textAlign: 'center',
                      color: isDark ? '#34d399' : '#047857',
                      outline: 'none',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => { setRequiere2FA(false); setTotpCode(''); setError(null); }}
                    style={{ marginTop: '0.4rem', background: 'none', border: 'none', color: isDark ? '#94a3b8' : '#475569', fontSize: '11.5px', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}
                  >
                    Cambiar de usuario
                  </button>
                </div>
              )}

              {/* Botón de Acceso (Esmeralda Corporativo) */}
              <button
                type="submit"
                disabled={loading}
                style={{
                  width: '100%',
                  marginTop: '0.35rem',
                  padding: '0.875rem 1rem',
                  borderRadius: '0.75rem',
                  border: 'none',
                  background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                  color: '#ffffff',
                  fontSize: '0.875rem',
                  fontWeight: 800,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.5rem',
                  cursor: loading ? 'not-allowed' : 'pointer',
                  boxShadow: '0 10px 24px -4px rgba(16, 185, 129, 0.38)',
                }}
                className="w-full hover:brightness-110 active:scale-[0.99] transition duration-150 disabled:opacity-70"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Validando credenciales...</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-4 h-4" />
                    <span>Entrar al Sistema</span>
                  </>
                )}
              </button>
            </form>
          )}

          {mostrarQrApp && (
            <div
              style={{
                marginTop: '16px',
                paddingTop: '14px',
                borderTop: isDark ? '1px solid #22303c' : '1px solid #e2e8f0',
                textAlign: 'center',
              }}
            >
              <button
                type="button"
                onClick={() => setModalQrApp(true)}
                style={{
                  width: '100%',
                  padding: '10px 14px',
                  borderRadius: '12px',
                  border: isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0',
                  background: isDark ? 'rgba(16, 185, 129, 0.12)' : '#ecfdf5',
                  color: isDark ? '#6ee7b7' : '#047857',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                }}
              >
                <QrCode className="w-4 h-4" />
                <span>Apps Móviles: PWA &amp; Expo APK (QR)</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <QrDescargaAppModal open={modalQrApp} onClose={() => setModalQrApp(false)} />

      <div className="relative z-10 mt-6 text-center space-y-1.5">
        <p className="text-xs font-medium" style={{ color: '#64748b' }}>
          &copy; {new Date().getFullYear()} {tituloCompleto} &bull; TrazaLac
        </p>
        <div className="flex items-center justify-center gap-3 text-[11px] font-semibold" style={{ color: '#64748b' }}>
          <Link to="/privacidad" className="hover:underline" style={{ color: isDark ? '#94a3b8' : '#475569' }}>
            Política de Privacidad
          </Link>
          <span>&bull;</span>
          <Link to="/terminos" className="hover:underline" style={{ color: isDark ? '#94a3b8' : '#475569' }}>
            Términos de Servicio
          </Link>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
