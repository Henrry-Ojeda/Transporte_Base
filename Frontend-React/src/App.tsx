import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, MutationCache } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import apiClient, { isMobileDevice as detectMobileDevice } from '@/api/client';
import { getAuthToken } from '@/utils/webSessionGuard';
import { updateAppIcon } from '@/utils/pwaIcons';

import { LoginPage } from '@/modules/auth/LoginPage';
import { DescargarAppPage } from '@/modules/auth/DescargarAppPage';
import { PrivacidadPage } from '@/modules/auth/PrivacidadPage';
import { TerminosPage } from '@/modules/auth/TerminosPage';
import { ProtectedRoute } from '@/components/common/ProtectedRoute';
import { MainLayout } from '@/components/layout/MainLayout';
import { SessionMonitor } from '@/components/common/SessionMonitor';
import { TenantModuleMonitor } from '@/components/common/TenantModuleMonitor';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { TrazaLacLoader } from '@/components/common/TrazaLacLoader';
import { setOnLogoutListener, useAuthStore } from '@/stores/authStore';
import { registerLiveSyncQueryClient } from '@/utils/liveDataSync';

// Helper para lazy-loading limpio con auto-recuperación silenciosa si un deploy nuevo invalidó chunks previos
const lazyNamed = <T extends Record<string, any>>(
  loader: () => Promise<T>,
  exportName: keyof T
) =>
  lazy(async () => {
    try {
      const mod = await loader();
      if (!mod || !mod[exportName]) {
        throw new Error(`Loading chunk failed: missing export ${String(exportName)}`);
      }
      return { default: mod[exportName] as React.ComponentType<any> };
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      const isChunkError =
        msg.includes('Failed to fetch dynamically imported module') ||
        msg.includes('Importing a module script failed') ||
        msg.includes('Loading chunk') ||
        msg.includes('error loading dynamically imported module') ||
        msg.includes('MIME type') ||
        msg.includes('text/html') ||
        msg.includes('Unexpected token');

      if (isChunkError && typeof window !== 'undefined' && navigator.onLine) {
        const lastReload = Number(sessionStorage.getItem('vite_chunk_reload_at') || '0');
        if (Date.now() - lastReload > 15000) {
          sessionStorage.setItem('vite_chunk_reload_at', String(Date.now()));
          try {
            if ('caches' in window) {
              const keys = await caches.keys();
              await Promise.all(keys.map((k) => caches.delete(k)));
            }
          } catch {}
          window.location.reload();
          return new Promise(() => {}) as any;
        }
      }
      throw err;
    }
  });

// Dashboard & Operaciones (Code-Splitting por ruta)
const DashboardPage = lazyNamed(() => import('@/modules/dashboard/DashboardPage'), 'DashboardPage');
const LogisticaRutasPage = lazyNamed(() => import('@/modules/operaciones/LogisticaRutasPage'), 'LogisticaRutasPage');
const RecoleccionRutasPage = lazyNamed(() => import('@/modules/operaciones/RecoleccionRutasPage'), 'RecoleccionRutasPage');
const ViajesTicketsPage = lazyNamed(() => import('@/modules/operaciones/ViajesTicketsPage'), 'ViajesTicketsPage');
const ReceptoriaPage = lazyNamed(() => import('@/modules/operaciones/ReceptoriaPage'), 'ReceptoriaPage');
const CalidadLechePage = lazyNamed(() => import('@/modules/operaciones/CalidadLechePage'), 'CalidadLechePage');
const SeguimientoFincasPage = lazyNamed(() => import('@/modules/operaciones/SeguimientoFincasPage'), 'SeguimientoFincasPage');
const BalanceLechePage = lazyNamed(() => import('@/modules/operaciones/BalanceLechePage'), 'BalanceLechePage');
const BufalaPage = lazyNamed(() => import('@/modules/operaciones/BufalaPage'), 'BufalaPage');
const EvolucionFincasPage = lazyNamed(() => import('@/modules/operaciones/EvolucionFincasPage'), 'EvolucionFincasPage');
const ControlTanquesPage = lazyNamed(() => import('@/modules/operaciones/ControlTanquesPage'), 'ControlTanquesPage');

// Catálogos
const FincasPage = lazyNamed(() => import('@/modules/catalogos/FincasPage'), 'FincasPage');
const PropietariosPage = lazyNamed(() => import('@/modules/catalogos/PropietariosPage'), 'PropietariosPage');
const ConductoresPage = lazyNamed(() => import('@/modules/catalogos/ConductoresPage'), 'ConductoresPage');
const CamionesPage = lazyNamed(() => import('@/modules/catalogos/CamionesPage'), 'CamionesPage');
const CompaniasPage = lazyNamed(() => import('@/modules/catalogos/CompaniasPage'), 'CompaniasPage');
const BancosPage = lazyNamed(() => import('@/modules/catalogos/BancosPage'), 'BancosPage');
const EmpresaPage = lazyNamed(() => import('@/modules/catalogos/EmpresaPage'), 'EmpresaPage');

// Flota & Mantenimiento
const CombustiblePage = lazyNamed(() => import('@/modules/combustible/CombustiblePage'), 'CombustiblePage');
const MantenimientoPage = lazyNamed(() => import('@/modules/mantenimiento/MantenimientoPage'), 'MantenimientoPage');
const RepuestosPage = lazyNamed(() => import('@/modules/repuestos/RepuestosPage'), 'RepuestosPage');

// Liquidación & Finanzas
const SemanasPage = lazyNamed(() => import('@/modules/finanzas/SemanasPage'), 'SemanasPage');
const LiquidacionesPage = lazyNamed(() => import('@/modules/finanzas/LiquidacionesPage'), 'LiquidacionesPage');
const PagosNominaPage = lazyNamed(() => import('@/modules/finanzas/PagosNominaPage'), 'PagosNominaPage');
const AdministracionGeneralPage = lazyNamed(() => import('@/modules/finanzas/AdministracionGeneralPage'), 'AdministracionGeneralPage');
const GastosOperativosPage = lazyNamed(() => import('@/modules/finanzas/GastosOperativosPage'), 'GastosOperativosPage');

// Adelantos
const AbonosCompaniasPage = lazyNamed(() => import('@/modules/finanzas/AbonosCompaniasPage'), 'AbonosCompaniasPage');
const AdelantosUnificadoPage = lazyNamed(() => import('@/modules/finanzas/AdelantosUnificadoPage'), 'AdelantosUnificadoPage');

// Sistema & Reportes
const ReportesPage = lazyNamed(() => import('@/modules/sistema/ReportesPage'), 'ReportesPage');
const HistorialBcvPage = lazyNamed(() => import('@/modules/sistema/HistorialBcvPage'), 'HistorialBcvPage');
const GestionDataPage = lazyNamed(() => import('@/modules/data/GestionDataPage'), 'GestionDataPage');
const UsuariosPage = lazyNamed(() => import('@/modules/sistema/UsuariosPage'), 'UsuariosPage');
const MiCuentaPage = lazyNamed(() => import('@/modules/sistema/MiCuentaPage'), 'MiCuentaPage');
const PermisosPage = lazyNamed(() => import('@/modules/sistema/PermisosPage'), 'PermisosPage');
const ConfiguracionPage = lazyNamed(() => import('@/modules/sistema/ConfiguracionPage'), 'ConfiguracionPage');
const AppMovilPage = lazyNamed(() => import('@/modules/movil/AppMovilPage'), 'AppMovilPage');

const RouteFallback: React.FC = () => (
  <TrazaLacLoader fullHeight showBrand label="Cargando módulo..." />
);

const queryClient: QueryClient = new QueryClient({
  mutationCache: new MutationCache({
    onSuccess: () => {
      queryClient.invalidateQueries();
    },
  }),
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: true,
      refetchOnMount: 'always',
      refetchOnReconnect: true,
      retry: 1,
      staleTime: 0,
    },
  },
});

registerLiveSyncQueryClient(queryClient);

setOnLogoutListener(() => {
  queryClient.clear();
});

if (typeof window !== 'undefined') {
  const currentHost = window.location.hostname.toLowerCase();
  if (currentHost.includes('queseracampoverde.duckdns.org')) {
    window.location.replace(`https://lacteos-campoverde.vercel.app${window.location.pathname}${window.location.search}`);
  } else if (currentHost.includes('transportevc.duckdns.org')) {
    window.location.replace(`https://transporte-vergel-carrillo.vercel.app${window.location.pathname}${window.location.search}`);
  }
}

const HomeRedirect: React.FC = () => {
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const rol = (user?.rol || '').toUpperCase();

  let tieneDispositivoValido = false;
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem('movil_device_info');
      if (raw) {
        const d = JSON.parse(raw);
        const userCod = String((user as any)?.empresaCodigo || '').toUpperCase().trim();
        const devCod = String(d.empresaCodigo || '').toUpperCase().trim();
        tieneDispositivoValido = !userCod || !devCod || userCod === devCod;
      }
    } catch {
      tieneDispositivoValido = false;
    }
  }

  const isStandalonePwa = typeof window !== 'undefined' && (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as any)?.standalone === true
  );

  const isMobileDevice = detectMobileDevice();

  // Solo redirigir automáticamente a /movil si es teléfono/tablet (PWA o navegador móvil) o chofer autenticado.
  // En PC/laptop de escritorio sin sesión activa, SIEMPRE ir a /login.
  if ((isStandalonePwa && isMobileDevice) || (isAuthenticated && (rol.includes('CHOFER') || rol.includes('CONDUCTOR')))) {
    return <Navigate to="/movil" replace />;
  }
  if (!isAuthenticated) {
    if (isMobileDevice && tieneDispositivoValido) {
      return <Navigate to="/movil" replace />;
    }
    if (isMobileDevice) {
      return <Navigate to="/movil" replace />;
    }
    return <Navigate to="/login" replace />;
  }
  return <Navigate to="/dashboard" replace />;
};

const DynamicAppIconSync: React.FC = () => {
  React.useEffect(() => {
    try {
      const savedLogo = localStorage.getItem('app_empresa_logo') || localStorage.getItem('movil_tenant_logo');
      const savedNombre = localStorage.getItem('app_empresa_nombre') || localStorage.getItem('movil_tenant_nombre') || undefined;
      if (savedLogo || savedNombre) {
        updateAppIcon(savedLogo || undefined, savedNombre);
      }

      const hasToken = !!getAuthToken();
      if (!hasToken) return;

      apiClient.get<any>('/catalogos/empresa')
        .then((res) => {
          const logo = res.data?.logoUrl || res.data?.LogoUrl;
          const nombre = res.data?.nombre || res.data?.nombreEmpresa || res.data?.Nombre;
          if (logo) {
            localStorage.setItem('app_empresa_logo', logo);
            localStorage.setItem('movil_tenant_logo', logo);
          }
          if (nombre) {
            localStorage.setItem('app_empresa_nombre', nombre);
          }
          if (logo || nombre) {
            updateAppIcon(logo, nombre);
          }
        })
        .catch(() => {});
    } catch {}
  }, []);

  return null;
};

export const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <DynamicAppIconSync />
        <BrowserRouter useTransitions={false}>
          <SessionMonitor />
          <TenantModuleMonitor />
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route index element={<HomeRedirect />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/privacidad" element={<PrivacidadPage />} />
              <Route path="/terminos" element={<TerminosPage />} />
              <Route path="/descargar-app" element={<DescargarAppPage />} />
              <Route path="/movil" element={<AppMovilPage />} />
              <Route path="/app" element={<AppMovilPage />} />

              <Route
                element={
                  <ProtectedRoute>
                    <MainLayout />
                  </ProtectedRoute>
                }
              >
                {/* Operaciones */}
                <Route path="/dashboard" element={<ProtectedRoute requiredTabId="dashboard"><DashboardPage /></ProtectedRoute>} />
                <Route path="/rutas" element={<ProtectedRoute requiredTabId="rutas"><RecoleccionRutasPage /></ProtectedRoute>} />
                <Route path="/viajes" element={<ProtectedRoute requiredTabId="viajes"><ViajesTicketsPage /></ProtectedRoute>} />
                <Route path="/receptoria" element={<ProtectedRoute requiredTabId="receptoria" requiredTenantModule="MOD_RECEPTORIA"><ReceptoriaPage /></ProtectedRoute>} />
                <Route path="/calidad-leche" element={<ProtectedRoute requiredTabId="calidad-leche" requiredTenantModule="MOD_CALIDAD_LECHE"><CalidadLechePage /></ProtectedRoute>} />
                <Route path="/seguimiento-fincas" element={<ProtectedRoute requiredTabId="seguimiento-fincas"><SeguimientoFincasPage /></ProtectedRoute>} />
                <Route path="/balance" element={<ProtectedRoute requiredTabId="balance"><BalanceLechePage /></ProtectedRoute>} />
                <Route path="/evolucion-fincas" element={<ProtectedRoute requiredTabId="evolucion-fincas"><EvolucionFincasPage /></ProtectedRoute>} />
                <Route path="/control-tanques" element={<ProtectedRoute requiredTabId="control-tanques" requiredTenantModule="MOD_CONTROL_TANQUES"><ControlTanquesPage /></ProtectedRoute>} />
                <Route path="/logistica" element={<ProtectedRoute requiredTabId="rutas-planificacion" requiredTenantModule="MOD_LOGISTICA_RUTAS"><LogisticaRutasPage /></ProtectedRoute>} />
                <Route path="/planificacion-rutas" element={<Navigate to="/logistica?tab=circuitos" replace />} />
                <Route path="/planificacion-rutas-choferes" element={<Navigate to="/logistica?tab=planificacion" replace />} />
                <Route path="/mapa-rutas" element={<Navigate to="/logistica?tab=mapa" replace />} />
                <Route path="/bufala" element={<ProtectedRoute requiredTabId="bufala" requiredTenantModule="MOD_LECHE_BUFALA"><BufalaPage /></ProtectedRoute>} />

                {/* Catálogos */}
                <Route path="/fincas" element={<ProtectedRoute requiredTabId="fincas"><FincasPage /></ProtectedRoute>} />
                <Route path="/propietarios" element={<ProtectedRoute requiredTabId="propietarios"><PropietariosPage /></ProtectedRoute>} />
                <Route path="/conductores" element={<ProtectedRoute requiredTabId="conductores"><ConductoresPage /></ProtectedRoute>} />
                <Route path="/camiones" element={<ProtectedRoute requiredTabId="camiones"><CamionesPage /></ProtectedRoute>} />
                <Route path="/companias" element={<ProtectedRoute requiredTabId="companias"><CompaniasPage /></ProtectedRoute>} />
                <Route path="/bancos" element={<ProtectedRoute requiredTabId="bancos"><BancosPage /></ProtectedRoute>} />
                <Route path="/empresa" element={<ProtectedRoute requiredTabId="empresa"><EmpresaPage /></ProtectedRoute>} />

                {/* Flota & Taller */}
                <Route path="/combustible" element={<ProtectedRoute requiredTabId="combustible" requiredTenantModule="MOD_COMBUSTIBLE"><CombustiblePage /></ProtectedRoute>} />
                <Route path="/mantenimiento" element={<ProtectedRoute requiredTabId="mantenimiento" requiredTenantModule="MOD_MANTENIMIENTO"><MantenimientoPage /></ProtectedRoute>} />
                <Route path="/repuestos" element={<ProtectedRoute requiredTabId="repuestos" requiredTenantModule="MOD_REPUESTOS"><RepuestosPage /></ProtectedRoute>} />

                {/* Liquidación & Pagos */}
                <Route path="/semanas" element={<ProtectedRoute requiredTabId="semanas" requiredTenantModule="MOD_LIQUIDACIONES"><SemanasPage /></ProtectedRoute>} />
                <Route path="/liquidaciones" element={<ProtectedRoute requiredTabId="liquidaciones" requiredTenantModule="MOD_LIQUIDACIONES"><LiquidacionesPage /></ProtectedRoute>} />
                <Route path="/pagos-nomina" element={<ProtectedRoute requiredTabId="pagos-personal" requiredTenantModule="MOD_PAGOS_PERSONAL"><PagosNominaPage /></ProtectedRoute>} />
                <Route path="/pagos-personal" element={<Navigate to="/pagos-nomina?tab=nomina" replace />} />
                <Route path="/historial-pagos" element={<Navigate to="/pagos-nomina?tab=historial" replace />} />
                <Route path="/administracion" element={<ProtectedRoute requiredTabId="administracion"><AdministracionGeneralPage /></ProtectedRoute>} />
                <Route path="/gastos-operativos" element={<ProtectedRoute requiredTabId="gastos-operativos" requiredTenantModule="MOD_CONTROL_GASTOS"><GastosOperativosPage /></ProtectedRoute>} />

                {/* Adelantos & Cobranzas */}
                <Route path="/adelantos" element={<ProtectedRoute requiredTabId="adelantos" requiredTenantModule="MOD_LIQUIDACIONES"><AdelantosUnificadoPage /></ProtectedRoute>} />
                <Route path="/adelantos-fincas" element={<Navigate to="/adelantos?tab=fincas" replace />} />
                <Route path="/abonos-companias" element={<ProtectedRoute requiredTabId="abonos-companias"><AbonosCompaniasPage /></ProtectedRoute>} />
                <Route path="/otros-adelantos" element={<Navigate to="/adelantos?tab=personal" replace />} />
                <Route path="/adelantos-personal" element={<Navigate to="/adelantos?tab=personal" replace />} />
                <Route path="/adelantos-receptoria" element={<Navigate to="/adelantos?tab=receptoria" replace />} />
                <Route path="/abonos-amortizaciones" element={<Navigate to="/adelantos?tab=amortizaciones" replace />} />
                <Route path="/historial-adelantos" element={<Navigate to="/adelantos?tab=historial" replace />} />

                {/* Reportes */}
                <Route path="/reportes" element={<ProtectedRoute requiredTabId="reportes"><ReportesPage /></ProtectedRoute>} />
                <Route path="/historial-bcv" element={<ProtectedRoute requiredTabId="historial-bcv" requiredTenantModule="MOD_HISTORIAL_BCV"><HistorialBcvPage /></ProtectedRoute>} />

                {/* Sistema & Mi Cuenta */}
                <Route path="/mi-cuenta" element={<ProtectedRoute requiredTabId="perfil"><MiCuentaPage /></ProtectedRoute>} />
                <Route path="/perfil" element={<ProtectedRoute requiredTabId="perfil"><MiCuentaPage defaultTab="perfil" /></ProtectedRoute>} />
                <Route path="/datos-bancarios" element={<ProtectedRoute requiredTabId="datos-bancarios"><MiCuentaPage defaultTab="banco" /></ProtectedRoute>} />
                <Route path="/perfil/banco" element={<ProtectedRoute requiredTabId="datos-bancarios"><MiCuentaPage defaultTab="banco" /></ProtectedRoute>} />
                <Route path="/tiempo-sesion" element={<ProtectedRoute requiredTabId="configuracion-sesion"><MiCuentaPage defaultTab="sesion" /></ProtectedRoute>} />
                <Route path="/data" element={<ProtectedRoute requiredTabId="data"><GestionDataPage /></ProtectedRoute>} />
                <Route path="/gestion-data" element={<ProtectedRoute requiredTabId="data"><GestionDataPage /></ProtectedRoute>} />
                <Route path="/usuarios" element={<ProtectedRoute requiredTabId="usuarios"><UsuariosPage /></ProtectedRoute>} />
                <Route path="/permisos" element={<ProtectedRoute requiredTabId="permisos"><PermisosPage /></ProtectedRoute>} />
                <Route path="/configuracion" element={<ProtectedRoute requiredTabId="configuracion-sistema"><ConfiguracionPage /></ProtectedRoute>} />
              </Route>

              <Route path="*" element={<HomeRedirect />} />
            </Routes>
          </Suspense>
          <Toaster position="top-right" richColors closeButton />
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
};

export default App;
