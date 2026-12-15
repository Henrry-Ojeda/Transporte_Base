/**
 * Utilidad para sincronizar el logo de la empresa como icono de la aplicación (PWA, Favicon y Apple Touch Icon)
 */
export const updateAppIcon = (logoUrl?: string, appTitle: string = 'TrazaLac') => {
  if (typeof document === 'undefined') return;

  // Si la empresa no tiene logo propio en BD, forzamos /icon-192.png (TrazaLac 3C) con cache-buster por tenant
  // para evitar que el navegador conserve el favicon cacheado de otro cliente en el mismo host (ej. localhost)
  const cleanLogoUrl =
    logoUrl && logoUrl.trim()
      ? logoUrl.trim()
      : `/icon-192.png?t=${encodeURIComponent(appTitle || 'default')}`;

  if (appTitle && appTitle.trim()) {
    const titleClean = appTitle.trim();
    document.title =
      titleClean.toLowerCase() === 'trazalac'
        ? 'TrazaLac — Gestión y Trazabilidad Láctea'
        : `${titleClean} — TrazaLac`;
  }

  try {
    // 1. Favicon en el navegador (Pestaña)
    const existingFavicons = document.querySelectorAll<HTMLLinkElement>("link[rel*='icon']");
    if (existingFavicons.length > 0) {
      existingFavicons.forEach((el) => {
        el.href = cleanLogoUrl;
      });
    } else {
      const link = document.createElement('link');
      link.rel = 'icon';
      link.href = cleanLogoUrl;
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

