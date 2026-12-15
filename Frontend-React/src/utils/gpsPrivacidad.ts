export interface CoordenadasGps {
  latitud: number;
  longitud: number;
  precisionMetros?: number;
}

export const esTicketAbiertoGps = (viaje: any): boolean => {
  if (!viaje) return false;
  if (typeof viaje.procesoActualId === 'number') {
    return viaje.procesoActualId === 1;
  }
  return String(viaje.estado || '').toUpperCase() === 'ABIERTO';
};

const intentarGetPosition = (highAccuracy: boolean, timeoutMs: number): Promise<CoordenadasGps | null> => {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({
            latitud: Number(pos.coords.latitude.toFixed(6)),
            longitud: Number(pos.coords.longitude.toFixed(6)),
            precisionMetros: pos.coords.accuracy ? Number(pos.coords.accuracy.toFixed(1)) : undefined,
          });
        },
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(null);
        },
        { enableHighAccuracy: highAccuracy, timeout: timeoutMs, maximumAge: 60000 }
      );
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
};

export const capturarGpsSilencioso = async (timeoutMs = 3000): Promise<CoordenadasGps | null> => {
  const high = await intentarGetPosition(true, timeoutMs);
  if (high) return high;
  // Fallback para laptops/PCs sin chip GPS (ubicación por Wi-Fi/red)
  return await intentarGetPosition(false, Math.max(timeoutMs, 3500));
};

export interface ResultadoGpsObligatorio {
  ok: boolean;
  coords?: CoordenadasGps;
  motivo?: 'SIN_SOPORTE' | 'PERMISO_DENEGADO' | 'GPS_APAGADO' | 'TIMEOUT';
  mensaje?: string;
}

/**
 * Validación estricta de GPS obligatorio para Choferes:
 * Si el permiso fue denegado o el GPS del teléfono está apagado, devuelve ok: false para bloquear operaciones.
 */
export const verificarGpsObligatorio = (timeoutMs = 8000): Promise<ResultadoGpsObligatorio> => {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve({
        ok: false,
        motivo: 'SIN_SOPORTE',
        mensaje: 'Este dispositivo o navegador no soporta geolocalización GPS.',
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          ok: true,
          coords: {
            latitud: Number(pos.coords.latitude.toFixed(6)),
            longitud: Number(pos.coords.longitude.toFixed(6)),
            precisionMetros: pos.coords.accuracy ? Number(pos.coords.accuracy.toFixed(1)) : undefined,
          },
        });
      },
      (err) => {
        if (err.code === 1) {
          resolve({
            ok: false,
            motivo: 'PERMISO_DENEGADO',
            mensaje: 'Permiso de ubicación denegado en el navegador. En PWA el permiso se activa dentro de Chrome/Safari (no aparece como app separada en Ajustes).',
          });
        } else if (err.code === 2) {
          resolve({
            ok: false,
            motivo: 'GPS_APAGADO',
            mensaje: 'El GPS de tu teléfono está apagado o sin señal satelital. Enciende la Ubicación del teléfono para continuar.',
          });
        } else {
          resolve({
            ok: false,
            motivo: 'TIMEOUT',
            mensaje: 'No se pudo obtener tu ubicación GPS a tiempo. Verifica que el GPS del teléfono esté encendido e intenta nuevamente.',
          });
        }
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 }
    );
  });
};

const escapeHtmlGps = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Construye una guía visual paso a paso (adaptada a Android Chrome o iPhone Safari)
 * explicando dónde activar el GPS cuando se usa la versión Web/PWA.
 */
export const construirGuiaPermisoGpsHtml = (
  motivo?: ResultadoGpsObligatorio['motivo'],
  mensajeFallback?: string
): string => {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const esIos = /iPhone|iPad|iPod/i.test(ua);
  const hostActual =
    typeof window !== 'undefined' && window.location?.host
      ? escapeHtmlGps(window.location.host)
      : 'este sitio';

  if (motivo === 'PERMISO_DENEGADO') {
    if (esIos) {
      return `
        <div style="text-align:left;font-size:13px;line-height:1.45;color:#334155;">
          <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:10px 12px;margin-bottom:10px;color:#9a3412;font-weight:700;font-size:12px;">
            ⚠️ En versión Web/PWA (iPhone), el permiso está dentro de <b>Safari</b>, no como app aparte.
          </div>
          <ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;">
            <li>Abre <b>Ajustes</b> del iPhone ➔ <b>Privacidad y seguridad</b> ➔ <b>Localización</b> (asegúrate que esté activada).</li>
            <li>En esa misma lista entra a <b>Sitios web de Safari</b> ➔ selecciona <b>Al usar la app</b> y activa <b>Ubicación precisa</b>.</li>
            <li>Cierra y vuelve a abrir la app, luego toca <b>Reintentar</b>.</li>
          </ol>
        </div>
      `;
    }

    return `
      <div style="text-align:left;font-size:13px;line-height:1.45;color:#334155;">
        <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:10px 12px;margin-bottom:10px;color:#9a3412;font-weight:700;font-size:12px;">
          ⚠️ Como usas la versión Web/PWA, el permiso <b>no aparece bajo el nombre de la app</b> en Ajustes: se activa dentro de <b>Google Chrome</b> (o tu navegador).
        </div>
        <ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;">
          <li><b>Enciende el GPS:</b> baja la barra superior del teléfono y activa <b>Ubicación</b>.</li>
          <li><b>Permiso a Chrome:</b> ve a <b>Ajustes</b> ➔ <b>Aplicaciones</b> ➔ <b>Chrome</b> ➔ <b>Permisos</b> ➔ <b>Ubicación</b> ➔ <b>Permitir solo mientras se usa</b> (+ <i>Ubicación precisa</i>).</li>
          <li><b>Desbloquea este sitio:</b> abre <b>Chrome</b> ➔ menú <b>⋮</b> ➔ <b>Configuración</b> ➔ <b>Configuración de sitios</b> ➔ <b>Ubicación</b> ➔ <b>Bloqueados</b> ➔ toca <code>${hostActual}</code> ➔ <b>Permitir</b>.</li>
          <li><b>Cierra y vuelve a abrir la app</b> (o toca <b>Ya lo activé, Reintentar</b>).</li>
        </ol>
        <div style="margin-top:9px;background:#f1f5f9;border-radius:8px;padding:8px 10px;font-size:11.5px;color:#475569;">
          💡 <b>Atajo rápido:</b> mantén presionado el ícono de la app en tu pantalla ➔ <b>Info. de la app</b> ➔ <b>Configuración del sitio</b> ➔ <b>Ubicación</b> ➔ <b>Permitir</b>.
        </div>
      </div>
    `;
  }

  return `
    <div style="text-align:left;font-size:13px;line-height:1.45;color:#334155;">
      <p style="margin:0 0 8px 0;">${escapeHtmlGps(mensajeFallback || 'No se pudo obtener tu ubicación GPS.')}</p>
      <ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:5px;">
        <li>Baja la barra superior del teléfono y verifica que <b>Ubicación / GPS</b> esté encendido.</li>
        <li>Si estás bajo techo metálico, acércate a una ventana o sal al exterior unos segundos.</li>
        <li>Toca <b>Ya lo activé, Reintentar</b>.</li>
      </ol>
    </div>
  `;
};
