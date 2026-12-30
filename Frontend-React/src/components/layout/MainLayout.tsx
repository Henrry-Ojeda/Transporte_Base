import React, { Suspense, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { ChatAssistantWidget } from '../common/ChatAssistantWidget';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { useAuthStore } from '@/stores/authStore';
import { registrarAccesoApp, sincronizarAccesosPendientes } from '@/utils/appAccessTracker';

export const MainLayout: React.FC = () => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();
  const refreshPermissions = useAuthStore((s) => s.refreshPermissions);
  const lastSyncRef = useRef<number>(0);

  // Sincronizar permisos en vivo desde /api/auth/me al montar y al volver a la pestaña (throttle 20s)
  useEffect(() => {
    const sync = () => {
      const now = Date.now();
      if (now - lastSyncRef.current < 20_000) return;
      lastSyncRef.current = now;
      refreshPermissions();
    };
    sync();
    registrarAccesoApp('WEB', 'APERTURA_APP').catch(() => {});

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        registrarAccesoApp('WEB', 'REANUDACION').catch(() => {});
      }
    };
    const onOnline = () => {
      sincronizarAccesosPendientes().catch(() => {});
    };

    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, [refreshPermissions]);

  return (
    <div
      className="app-shell"
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--t-bg)',
        color: 'var(--t-text)',
        transition: 'background 0.25s ease, color 0.2s ease',
      }}
    >
      {/* Header Superior Fijo */}
      <Header onToggleSidebar={() => setSidebarOpen((prev) => !prev)} />

      {/* Backdrop Móvil */}
      {sidebarOpen && (
        <div
          className="sidebar-backdrop active"
          id="sidebarBackdrop"
          onClick={() => setSidebarOpen(false)}
          onTouchEnd={() => setSidebarOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9998,
            backgroundColor: 'rgba(9, 13, 20, 0.65)',
            backdropFilter: 'blur(4px)',
            cursor: 'pointer',
          }}
        />
      )}

      {/* Contenedor Principal: Dual-Rail Sidebar + Main Content */}
      <div className="main-layout" id="mainLayoutWrapper" style={{ background: 'transparent' }}>
        <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

        <main
          className="content-area main-content"
          id="mainContainer"
          style={{ background: 'transparent', color: 'var(--t-text)' }}
        >
          <ErrorBoundary key={location.pathname} fallbackTitle="Error al cargar el módulo">
            <Suspense
              fallback={
                <div className="flex items-center justify-center min-h-[55vh]">
                  <div className="flex flex-col items-center gap-3 text-slate-500">
                    <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" />
                    <span className="text-xs font-semibold tracking-wide uppercase">Cargando módulo...</span>
                  </div>
                </div>
              }
            >
              <div key={location.pathname} className="tzl-route-crossfade">
                <Outlet key={location.pathname} />
              </div>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {/* Asistente Virtual IA Flotante */}
      <ChatAssistantWidget />
    </div>
  );
};

export default MainLayout;
