/**
 * Utilidad para sincronizar el título de la empresa y mantener siempre el ícono oficial TrazaLac 3C
 * en la pestaña del navegador (Favicon), Apple Touch Icon y Manifest PWA.
 * El logo personalizado de cada empresa se muestra exclusivamente dentro de la interfaz (Header, Login y Recibos).
 */
export const updateAppIcon = (_logoUrl?: string, appTitle: string = 'TrazaLac') => {
  if (typeof document === 'undefined') return;

  // El favicon de la pestaña del navegador SIEMPRE conserva el ícono oficial TrazaLac 3C
  const officialFaviconUrl = '/favicon.png';

  if (appTitle && appTitle.trim()) {
    const titleClean = appTitle.trim();
    document.title =
      titleClean.toLowerCase() === 'trazalac'
        ? 'TrazaLac — Gestión y Trazabilidad Láctea'
        : `${titleClean} — TrazaLac`;
  }

  try {
    // 1. Favicon en el navegador (Pestaña) — siempre ícono oficial TrazaLac 3C
    const existingFavicons = document.querySelectorAll<HTMLLinkElement>("link[rel*='icon']:not([rel='apple-touch-icon'])");
    if (existingFavicons.length > 0) {
      existingFavicons.forEach((el) => {
        el.href = officialFaviconUrl;
      });
    } else {
      const link = document.createElement('link');
      link.rel = 'icon';
      link.type = 'image/png';
      link.href = officialFaviconUrl;
      document.head.appendChild(link);
    }

    // 2. Apple Touch Icon para iOS Safari ("Agregar a Pantalla de Inicio"):
    //    Siempre conserva el ícono oficial TrazaLac 3C (idéntico al APK de Expo) para que la PWA en iPhone luzca 1:1.
    let appleIcon = document.querySelector<HTMLLinkElement>("link[rel='apple-touch-icon']");
    if (!appleIcon) {
      appleIcon = document.createElement('link');
      appleIcon.rel = 'apple-touch-icon';
      document.head.appendChild(appleIcon);
    }
    appleIcon.href = '/apple-touch-icon.png';

    // 3. Manifest Dinámico PWA para iOS / Android ("Instalar Aplicación"):
    //    Mantiene identidad oficial TrazaLac + ícono 3C Carbono/Esmeralda/Dorado + paleta Carbono Fleet Pro (#090d16).
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const icon192 = `${origin}/icon-192.png`;
    const icon512 = `${origin}/icon-512.png`;

    const dynamicManifest = {
      id: '/movil',
      name: 'TrazaLac',
      short_name: 'TrazaLac',
      description: 'Sistema de Gestión y Trazabilidad Láctea',
      start_url: `${origin}/movil`,
      scope: `${origin}/`,
      display: 'standalone',
      background_color: '#090d16',
      theme_color: '#090d16',
      orientation: 'portrait',
      icons: [
        {
          src: icon192,
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any maskable',
        },
        {
          src: icon512,
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any maskable',
        },
      ],
    };

    const blob = new Blob([JSON.stringify(dynamicManifest)], { type: 'application/manifest+json' });
    const manifestBlobUrl = URL.createObjectURL(blob);

    let manifestLink = document.querySelector<HTMLLinkElement>('#dynamic-manifest');
    if (!manifestLink) {
      manifestLink = document.createElement('link');
      manifestLink.id = 'dynamic-manifest';
      manifestLink.rel = 'manifest';
      
      // Remover manifest estático previo para que el navegador adopte el nuevo icono de inmediato
      const oldManifest = document.querySelector<HTMLLinkElement>("link[rel='manifest']:not(#dynamic-manifest)");
      if (oldManifest) {
        oldManifest.remove();
      }
      document.head.appendChild(manifestLink);
    }
    manifestLink.href = manifestBlobUrl;
  } catch (err) {
    console.error('Error al actualizar icono dinámico de la app:', err);
  }
};

