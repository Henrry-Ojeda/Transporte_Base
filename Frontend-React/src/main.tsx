if (typeof window !== 'undefined' && window.location.hostname === 'campoverde-omega.vercel.app') {
  window.location.replace('https://lacteos-campoverde.vercel.app' + window.location.pathname + window.location.search + window.location.hash);
}

import React from 'react';
import ReactDOM from 'react-dom/client';
import '@/stores/themeStore';
import { getAuthToken, initWebSessionGuard } from '@/utils/webSessionGuard';
import { useAuthStore } from '@/stores/authStore';
import App from './App';
import './index.css';

async function bootstrap() {
  const { restartedNotice } = await initWebSessionGuard();
  const liveToken = getAuthToken();

  if (liveToken) {
    await useAuthStore.persist.rehydrate();
  } else {
    useAuthStore.setState({
      token: null,
      user: null,
      isAuthenticated: false,
      sessionExpiredMessage: restartedNotice ?? null,
    });
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

bootstrap();

