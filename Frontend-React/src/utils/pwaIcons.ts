const PALABRAS_MENORES_ES = new Set([
  'de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'o', 'u', 'en', 'a', 'al', 'por', 'para', 'con', 'sin',
]);

const SIGLAS_EXACTAS: Record<string, string> = {
  'c.a.': 'C.A.',
  'c.a': 'C.A.',
  's.a.': 'S.A.',
  's.a': 'S.A.',
  's.r.l.': 'S.R.L.',
  's.r.l': 'S.R.L.',
  'r.l.': 'R.L.',
  'f.p.': 'F.P.',
  'trazalac': 'TrazaLac',
  'bcv': 'BCV',
  'erp': 'ERP',
  'saas': 'SaaS',
  'gps': 'GPS',
};

/**
 * Formatea el nombre de la empresa respetando mayúsculas y minúsculas correctamente:
 * - Si viene todo en MAYÚSCULAS o todo en minúsculas (ej. "TRANSPORTE VERGEL & CARRILLO"),
 *   lo convierte a Title Case español ("Transporte Vergel & Carrillo"), conservando siglas (C.A., S.A., TrazaLac)
 *   y artículos/preposiciones en minúscula en medio del nombre.
 * - Si ya trae combinación intencional de mayúsculas y minúsculas (ej. "Productos Lácteos Campo Verde"),
 *   respeta exactamente su capitalización original.
 */
export const formatearNombreEmpresaTitulo = (raw: string): string => {
  const limpio = (raw || '').trim().replace(/\s+/g, ' ');
  if (!limpio) return '';

  const tieneMayus = /[A-ZÁÉÍÓÚÜÑ]/.test(limpio);
  const tieneMinus = /[a-záéíóúüñ]/.test(limpio);
  if (tieneMayus && tieneMinus) {
    return limpio;
  }

  return limpio
    .split(' ')
    .map((token, idx) => {
      const lower = token.toLowerCase();
      if (SIGLAS_EXACTAS[lower]) return SIGLAS_EXACTAS[lower];
      if (token === '&' || token === '-' || token === '/' || token === '·') return token;
      // Manejar signos pegados al final (ej. "C.A.," o "CARRILLO,")
      const matchPunc = token.match(/^([^.,;:()]+)([.,;:()]*)$/);
      if (matchPunc) {
        const base = matchPunc[1];
        const punc = matchPunc[2];
        const baseLower = base.toLowerCase();
        if (SIGLAS_EXACTAS[baseLower]) return `${SIGLAS_EXACTAS[baseLower]}${punc}`;
        if (idx > 0 && PALABRAS_MENORES_ES.has(baseLower)) return `${baseLower}${punc}`;
        return `${baseLower.charAt(0).toUpperCase()}${baseLower.slice(1)}${punc}`;
      }
      if (idx > 0 && PALABRAS_MENORES_ES.has(lower)) return lower;
      return `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
    })
    .join(' ');
};

/**
 * Utilidad para sincronizar el título de la empresa y mantener siempre el ícono oficial TrazaLac 3C
 * en la pestaña del navegador (Favicon), Apple Touch Icon y Manifest PWA.
 * El logo personalizado de cada empresa se muestra exclusivamente dentro de la interfaz (Header, Login y Recibos).
 */
export const updateAppIcon = (_logoUrl?: string, appTitle?: string) => {
  if (typeof document === 'undefined') return;

  // El favicon de la pestaña del navegador SIEMPRE conserva el ícono oficial TrazaLac 3C
  const officialFaviconUrl = '/favicon.png';

  const titleClean = (appTitle || '').trim();
  if (titleClean) {
    const esGenerico =
      titleClean.toLowerCase() === 'trazalac' ||
      titleClean.toLowerCase() === 'sistema de transporte';
    if (esGenerico) {
      // No sobrescribir un título de empresa ya cargado con el genérico
      if (!document.title || !document.title.startsWith('TrazaLac - ') || document.title === 'TrazaLac - Gestión y Trazabilidad Láctea') {
        document.title = 'TrazaLac - Gestión y Trazabilidad Láctea';
      }
    } else {
      const nombreFormateado = formatearNombreEmpresaTitulo(titleClean);
      document.title = `TrazaLac - ${nombreFormateado}`;
    }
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

