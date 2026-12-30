import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Crosshair,
  Layers,
  MapPin,
  Radio,
  RefreshCw,
  Truck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { mapaRutasApi, type CamionEnVivoDto } from '@/api/mapaRutas.api';
import { catalogosApi } from '@/api/catalogos.api';
import type { CompaniaDto } from '@/types';

interface Props {
  compacto?: boolean;
  rutaId?: number;
  camionId?: number;
  choferId?: number;
  alturaMapa?: string;
}

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatHaceCuanto = (segundos?: number | null): string => {
  if (segundos == null) return 'Sin GPS aún';
  if (segundos < 60) return `Hace ${segundos}s`;
  const min = Math.floor(segundos / 60);
  if (min < 60) return `Hace ${min} min`;
  const hrs = Math.floor(min / 60);
  const rem = min % 60;
  return `Hace ${hrs}h ${rem}m`;
};

const getBadgeSenal = (estado: CamionEnVivoDto['estadoSenal']) => {
  switch (estado) {
    case 'EN_VIVO':
      return { label: 'EN VIVO', dot: '#10b981', bg: 'rgba(16,185,129,0.16)', text: '#059669' };
    case 'SENAL_DEBIL':
      return { label: 'SEÑAL DÉBIL', dot: '#f59e0b', bg: 'rgba(245,158,11,0.18)', text: '#b45309' };
    case 'SIN_SENAL':
      return { label: 'SIN SEÑAL (OFFLINE)', dot: '#ef4444', bg: 'rgba(239,68,68,0.16)', text: '#dc2626' };
    case 'POR_INICIAR':
      return { label: 'POR INICIAR', dot: '#6366f1', bg: 'rgba(99,102,241,0.14)', text: '#4338ca' };
    default:
      return { label: 'SIN GPS AÚN', dot: '#64748b', bg: 'rgba(100,116,139,0.15)', text: '#475569' };
  }
};

const createTruckLiveIcon = (cam: CamionEnVivoDto, seguido: boolean) => {
  const badge = getBadgeSenal(cam.estadoSenal);
  const placa = escapeHtml(cam.camionPlaca || cam.choferNombre.split(' ')[0]);
  const lts = Number(cam.totalLitrosFinca || 0).toLocaleString('es-VE');
  const pulseRing =
    cam.estadoSenal === 'EN_VIVO'
      ? `<span class="tz-live-ring" style="border-color:${cam.colorHex};"></span>`
      : '';

  return L.divIcon({
    className: 'tz-live-truck-marker',
    html: `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
      <div style="position:relative;width:${seguido ? 38 : 32}px;height:${seguido ? 38 : 32}px;border-radius:50%;background:${cam.colorHex};border:3px solid #ffffff;box-shadow:0 4px 14px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;color:#ffffff;font-size:${seguido ? 17 : 14}px;">
        ${pulseRing}
        <span>🚛</span>
        <span style="position:absolute;top:-2px;right:-2px;width:10px;height:10px;border-radius:50%;background:${badge.dot};border:2px solid #ffffff;"></span>
      </div>
      <div style="margin-top:3px;background:rgba(9,13,22,0.92);color:#f8fafc;border:1.5px solid ${cam.colorHex};border-radius:8px;padding:2px 7px;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 3px 10px rgba(0,0,0,0.35);">
        ${placa} • ${lts} L
      </div>
    </div>`,
    iconSize: [40, 56],
    iconAnchor: [20, 20],
  });
};

const createStopIcon = (color: string, recolectada: boolean, nombre: string) =>
  L.divIcon({
    className: 'tz-live-stop-marker',
    html: `<div style="display:flex;align-items:center;gap:4px;">
      <div style="width:12px;height:12px;border-radius:50%;background:${recolectada ? color : '#ffffff'};border:2.5px solid ${recolectada ? '#ffffff' : color};box-shadow:0 1px 5px rgba(0,0,0,0.4);"></div>
      <span style="background:rgba(15,23,42,0.84);color:#f8fafc;font-size:9.5px;font-weight:700;padding:1px 5px;border-radius:4px;white-space:nowrap;">${escapeHtml(nombre)}</span>
    </div>`,
    iconSize: [14, 14],
    iconAnchor: [6, 6],
  });

const createCompaniaIcon = (nombre: string, esPrincipal: boolean) =>
  L.divIcon({
    className: 'tz-live-compania-marker',
    html: `<div style="display:flex;flex-direction:column;align-items:center;">
      <div style="width:${esPrincipal ? 34 : 28}px;height:${esPrincipal ? 34 : 28}px;border-radius:10px;background:${esPrincipal ? '#059669' : '#4f46e5'};border:2.5px solid ${esPrincipal ? '#fbbf24' : '#ffffff'};box-shadow:0 4px 12px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;font-size:${esPrincipal ? 17 : 14}px;">
        ${esPrincipal ? '🏭' : '🏢'}
      </div>
      <span style="margin-top:2px;background:${esPrincipal ? 'rgba(6,78,59,0.95)' : 'rgba(30,27,75,0.92)'};color:#ffffff;border:1px solid ${esPrincipal ? '#34d399' : '#818cf8'};font-size:9.5px;font-weight:800;padding:1.5px 6px;border-radius:6px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.3);">
        ${esPrincipal ? 'RECEPTORÍA • ' : ''}${escapeHtml(nombre)}
      </span>
    </div>`,
    iconSize: [36, 48],
    iconAnchor: [18, 18],
  });

export const FlotaEnVivoMapPanel: React.FC<Props> = ({
  compacto = false,
  rutaId,
  camionId,
  choferId,
  alturaMapa,
}) => {
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [modoSatelite, setModoSatelite] = useState(false);
  const [mostrarPlantas, setMostrarPlantas] = useState(true);
  const [ticketSeguidoId, setTicketSeguidoId] = useState<number | null>(null);
  const [soloSeguido, setSoloSeguido] = useState(false);
  const [fincasExpandidas, setFincasExpandidas] = useState<Record<number, boolean>>({});

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersGroupRef = useRef<L.LayerGroup | null>(null);
  const osmLayerRef = useRef<L.TileLayer | null>(null);
  const satLayerRef = useRef<L.TileLayer | null>(null);
  const initialFitDoneRef = useRef(false);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['mapa-flota-en-vivo', rutaId || 0, camionId || 0, choferId || 0],
    queryFn: () =>
      mapaRutasApi.obtenerFlotaEnVivo({
        rutaId: rutaId || undefined,
        camionId: camionId || undefined,
        choferId: choferId || undefined,
      }),
    refetchInterval: autoRefresh ? 15000 : false,
    refetchIntervalInBackground: false,
  });

  const { data: companias = [] } = useQuery<CompaniaDto[]>({
    queryKey: ['companias-mapa-live'],
    queryFn: () => catalogosApi.getCompanias(true),
    staleTime: 60_000,
  });

  const companiasConGps = useMemo(
    () =>
      companias.filter(
        (c) =>
          c.latitud != null &&
          c.longitud != null &&
          Number.isFinite(Number(c.latitud)) &&
          Number.isFinite(Number(c.longitud)) &&
          Number(c.latitud) !== 0
      ),
    [companias]
  );

  const camiones = useMemo(() => data?.camiones || [], [data]);

  const camionesVisibles = useMemo(() => {
    if (soloSeguido && ticketSeguidoId) {
      return camiones.filter((c) => c.controlRutaId === ticketSeguidoId);
    }
    return camiones;
  }, [camiones, soloSeguido, ticketSeguidoId]);

  // Inicializar mapa Leaflet
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [10.05, -72.55],
      zoom: 11,
      zoomControl: true,
    });

    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    const sat = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        attribution: 'Esri Satellite',
      }
    );

    const group = L.layerGroup().addTo(map);

    mapRef.current = map;
    osmLayerRef.current = osm;
    satLayerRef.current = sat;
    layersGroupRef.current = group;

    const t = window.setTimeout(() => map.invalidateSize(), 250);
    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Cambiar capa Satélite / Calles
  useEffect(() => {
    const map = mapRef.current;
    const osm = osmLayerRef.current;
    const sat = satLayerRef.current;
    if (!map || !osm || !sat) return;
    if (modoSatelite) {
      if (map.hasLayer(osm)) map.removeLayer(osm);
      if (!map.hasLayer(sat)) sat.addTo(map);
    } else {
      if (map.hasLayer(sat)) map.removeLayer(sat);
      if (!map.hasLayer(osm)) osm.addTo(map);
    }
  }, [modoSatelite]);

  // Dibujar rutas por color, paradas y camiones en vivo
  useEffect(() => {
    const map = mapRef.current;
    const group = layersGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const bounds: L.LatLngExpression[] = [];
    const boundsPlantas: L.LatLngExpression[] = [];

    // 0. Receptoría Principal y Compañías con GPS
    if (mostrarPlantas) {
      companiasConGps.forEach((comp) => {
        const lat = Number(comp.latitud);
        const lng = Number(comp.longitud);
        const esPrincipal = Boolean(comp.esPrincipal);
        const mk = L.marker([lat, lng], {
          icon: createCompaniaIcon(comp.nombre, esPrincipal),
          zIndexOffset: esPrincipal ? 420 : 320,
        }).addTo(group);
        mk.bindPopup(
          `<div style="font-size:12px;min-width:195px;">
            <div style="font-weight:800;font-size:13px;color:${esPrincipal ? '#065f46' : '#312e81'};">
              ${esPrincipal ? '🏭' : '🏢'} ${escapeHtml(comp.nombre)}
            </div>
            <div style="margin:3px 0;">
              <span style="background:${esPrincipal ? '#dcfce7' : '#e0e7ff'};color:${esPrincipal ? '#166534' : '#3730a3'};font-size:10px;font-weight:800;padding:2px 6px;border-radius:99px;">
                ${esPrincipal ? 'RECEPTORÍA PRINCIPAL' : 'COMPAÑÍA / PLANTA'}
              </span>
            </div>
            ${comp.direccion ? `<div style="color:#475569;">📍 ${escapeHtml(comp.direccion)}</div>` : ''}
            <div style="font-size:10.5px;color:#64748b;font-family:monospace;margin-top:3px;">${lat.toFixed(6)}, ${lng.toFixed(6)}</div>
            <a href="https://www.google.com/maps?q=${lat},${lng}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:5px;color:#0284c7;font-weight:700;text-decoration:none;">Abrir en Google Maps ↗</a>
          </div>`
        );
        boundsPlantas.push([lat, lng]);
      });
    }

    camionesVisibles.forEach((cam) => {
      const esSeguido = ticketSeguidoId === cam.controlRutaId;
      const puntosValidos = (cam.puntos || []).filter(
        (p) => Number.isFinite(Number(p.latitud)) && Number.isFinite(Number(p.longitud)) && Number(p.latitud) !== 0
      );

      // 1. Polilínea del recorrido real del camión con su color único
      if (puntosValidos.length >= 2) {
        const coords: L.LatLngExpression[] = puntosValidos.map((p) => [Number(p.latitud), Number(p.longitud)]);
        L.polyline(coords, {
          color: '#090d16',
          weight: esSeguido ? 8 : 6,
          opacity: 0.45,
        }).addTo(group);

        const poly = L.polyline(coords, {
          color: cam.colorHex,
          weight: esSeguido ? 5 : 3.8,
          opacity: 0.95,
        }).addTo(group);

        poly.bindPopup(
          `<div style="font-size:12px;">
            <strong style="color:${cam.colorHex};">${escapeHtml(cam.choferNombre)}</strong><br/>
            Ticket #${cam.controlRutaId} • ${escapeHtml(cam.rutaNombre || 'Ruta Libre')}<br/>
            Recorrido: <strong>${cam.distanciaEstimadaKm} km</strong> • ${puntosValidos.length} pts GPS
          </div>`
        );

        coords.forEach((c) => bounds.push(c));
      }

      // 2. Paradas de fincas del ticket (recolectadas y pendientes)
      (cam.paradas || []).forEach((par) => {
        if (par.latitud != null && par.longitud != null && Number(par.latitud) !== 0) {
          const lat = Number(par.latitud);
          const lng = Number(par.longitud);
          const mk = L.marker([lat, lng], {
            icon: createStopIcon(cam.colorHex, par.recolectada, par.fincaNombre),
          }).addTo(group);
          mk.bindPopup(
            `<div style="font-size:12px;">
              <strong>${escapeHtml(par.fincaNombre)}</strong><br/>
              Estado: <strong>${par.recolectada ? `✅ Recolectada (${par.litros.toLocaleString('es-VE')} L)` : '⏳ Pendiente en ruta'}</strong><br/>
              Camión: ${escapeHtml(cam.camionPlaca || cam.choferNombre)}
            </div>`
          );
          bounds.push([lat, lng]);
        }
      });

      // 3. Marcador del camión en su última posición GPS
      if (cam.ultimaLatitud != null && cam.ultimaLongitud != null && Number(cam.ultimaLatitud) !== 0) {
        const lat = Number(cam.ultimaLatitud);
        const lng = Number(cam.ultimaLongitud);
        const badge = getBadgeSenal(cam.estadoSenal);
        const marker = L.marker([lat, lng], {
          icon: createTruckLiveIcon(cam, esSeguido),
          zIndexOffset: esSeguido ? 900 : 500,
        }).addTo(group);

        marker.bindPopup(
          `<div style="font-size:12px;min-width:190px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
              <strong style="font-size:13px;">🚛 ${escapeHtml(cam.camionPlaca || 'Sin placa')}</strong>
              <span style="background:${badge.bg};color:${badge.text};font-size:10px;font-weight:900;padding:2px 6px;border-radius:99px;">${badge.label}</span>
            </div>
            <div><strong>Chofer:</strong> ${escapeHtml(cam.choferNombre)}</div>
            <div><strong>Ticket:</strong> #${cam.controlRutaId} • ${escapeHtml(cam.rutaNombre || 'Ruta Libre')}</div>
            <div><strong>A bordo:</strong> ${cam.totalLitrosFinca.toLocaleString('es-VE')} L • ✅ ${cam.paradasRecolectadas} recogidas${(cam.paradasTotalesRuta || 0) > cam.paradasRecolectadas ? ` · ⏳ ${(cam.paradasTotalesRuta || 0) - cam.paradasRecolectadas} faltan` : ''}</div>
            <div><strong>Última señal:</strong> ${formatHaceCuanto(cam.segundosDesdeUltimaSenal)}</div>
            <div><strong>Recorrido:</strong> ${cam.distanciaEstimadaKm} km (${cam.puntos.length} pts)</div>
          </div>`
        );

        marker.on('click', () => setTicketSeguidoId(cam.controlRutaId));
        bounds.push([lat, lng]);

        if (esSeguido) {
          map.setView([lat, lng], Math.max(map.getZoom(), 14), { animate: true });
        }
      }
    });

    const fitTargets = bounds.length > 0 ? bounds : boundsPlantas;
    if (!ticketSeguidoId && !initialFitDoneRef.current && fitTargets.length > 0) {
      map.fitBounds(L.latLngBounds(fitTargets), { padding: [36, 36], maxZoom: 15 });
      initialFitDoneRef.current = true;
    }
  }, [camionesVisibles, ticketSeguidoId, mostrarPlantas, companiasConGps]);

  const seleccionarCamion = (cam: CamionEnVivoDto) => {
    const yaSeguido = ticketSeguidoId === cam.controlRutaId;
    if (yaSeguido) {
      setTicketSeguidoId(null);
      setSoloSeguido(false);
      return;
    }
    setTicketSeguidoId(cam.controlRutaId);
    if (mapRef.current && cam.ultimaLatitud != null && cam.ultimaLongitud != null) {
      mapRef.current.setView([Number(cam.ultimaLatitud), Number(cam.ultimaLongitud)], 14, { animate: true });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <style>{`
        @keyframes tzLivePulseRing {
          0% { transform: scale(0.95); opacity: 0.85; }
          100% { transform: scale(1.75); opacity: 0; }
        }
        .tz-live-ring {
          position: absolute;
          inset: -4px;
          border-radius: 50%;
          border: 2.5px solid #10b981;
          animation: tzLivePulseRing 1.8s ease-out infinite;
          pointer-events: none;
        }
      `}</style>

      {/* Barra de Control En Vivo */}
      <div
        style={{
          background: '#090d16',
          color: '#f8fafc',
          borderRadius: '16px',
          padding: compacto ? '10px 12px' : '12px 16px',
          border: '1px solid #1e293b',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: 'rgba(16,185,129,0.16)',
              border: '1px solid rgba(16,185,129,0.4)',
              color: '#34d399',
              fontSize: '11px',
              fontWeight: 900,
              padding: '4px 10px',
              borderRadius: '999px',
            }}
          >
            <Radio size={13} />
            {data?.totalActivos ?? 0} EN RUTA • {data?.totalConGpsEnVivo ?? 0} GPS EN VIVO
          </span>
          {ticketSeguidoId && (
            <button
              type="button"
              onClick={() => setSoloSeguido((s) => !s)}
              style={{
                background: soloSeguido ? '#38bdf8' : 'rgba(56,189,248,0.14)',
                color: soloSeguido ? '#090d16' : '#38bdf8',
                border: '1px solid rgba(56,189,248,0.4)',
                borderRadius: '9px',
                padding: '4px 10px',
                fontSize: '11px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {soloSeguido ? '👁️ Mostrando solo este camión' : '👁️ Filtrar solo camión seguido'}
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setMostrarPlantas((v) => !v)}
            style={{
              background: mostrarPlantas ? 'rgba(16,185,129,0.18)' : '#1e293b',
              color: mostrarPlantas ? '#6ee7b7' : '#94a3b8',
              border: `1px solid ${mostrarPlantas ? 'rgba(16,185,129,0.4)' : '#334155'}`,
              borderRadius: '9px',
              padding: '5px 10px',
              fontSize: '11px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
            title="Mostrar u ocultar Receptoría Principal y Compañías en el mapa"
          >
            <span>🏭 Plantas ({companiasConGps.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            style={{
              background: autoRefresh ? 'rgba(16,185,129,0.18)' : '#1e293b',
              color: autoRefresh ? '#6ee7b7' : '#94a3b8',
              border: `1px solid ${autoRefresh ? 'rgba(16,185,129,0.4)' : '#334155'}`,
              borderRadius: '9px',
              padding: '5px 10px',
              fontSize: '11px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            {autoRefresh ? <Wifi size={13} /> : <WifiOff size={13} />}
            <span>{autoRefresh ? 'Auto 15s ON' : 'Pausado'}</span>
          </button>
          <button
            type="button"
            onClick={() => setModoSatelite((v) => !v)}
            style={{
              background: modoSatelite ? '#38bdf8' : '#1e293b',
              color: modoSatelite ? '#090d16' : '#cbd5e1',
              border: '1px solid #334155',
              borderRadius: '9px',
              padding: '5px 10px',
              fontSize: '11px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <Layers size={13} />
            <span>{modoSatelite ? 'Satélite' : 'Mapa'}</span>
          </button>
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            style={{
              background: '#1e293b',
              color: '#38bdf8',
              border: '1px solid rgba(56,189,248,0.35)',
              borderRadius: '9px',
              padding: '5px 10px',
              fontSize: '11px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {/* Layout Mapa + Leyenda / Panel de Camiones */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: compacto ? '1fr' : 'minmax(0, 1fr) 330px',
          gap: '12px',
          alignItems: 'start',
        }}
      >
        {/* Contenedor Leaflet */}
        <div
          style={{
            position: 'relative',
            borderRadius: '18px',
            overflow: 'hidden',
            border: '1.5px solid #cbd5e1',
            boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
            background: '#0f172a',
          }}
        >
          <div
            ref={mapContainerRef}
            style={{ width: '100%', height: alturaMapa || (compacto ? '360px' : '540px'), zIndex: 1 }}
          />
          {!isLoading && camiones.length === 0 && (
            <div
              style={{
                position: 'absolute',
                bottom: '12px',
                left: '12px',
                right: '12px',
                zIndex: 500,
                background: 'rgba(9, 13, 22, 0.9)',
                color: '#cbd5e1',
                borderRadius: '12px',
                padding: '10px 14px',
                fontSize: '12px',
                fontWeight: 700,
                textAlign: 'center',
                border: '1px solid #334155',
              }}
            >
              No hay camiones con tickets abiertos en recolección en este momento.
            </div>
          )}
        </div>

        {/* Panel de Camiones por Color */}
        <div
          style={{
            background: '#ffffff',
            borderRadius: '18px',
            border: '1.5px solid #e2e8f0',
            padding: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            maxHeight: compacto ? 'none' : '540px',
            overflowY: 'auto',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '6px', borderBottom: '1px solid #f1f5f9' }}>
            <span style={{ fontSize: '12px', fontWeight: 900, color: '#0f172a', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <Truck size={15} color="#0284c7" /> Camiones Activos ({camiones.length})
            </span>
            {ticketSeguidoId && (
              <button
                type="button"
                onClick={() => {
                  setTicketSeguidoId(null);
                  setSoloSeguido(false);
                }}
                style={{
                  background: '#f1f5f9',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '3px 8px',
                  fontSize: '10.5px',
                  fontWeight: 800,
                  color: '#475569',
                  cursor: 'pointer',
                }}
              >
                Ver todos
              </button>
            )}
          </div>

          {camiones.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '20px 10px', fontSize: '12px', color: '#64748b' }}>
              Cuando un chofer abra un ticket de viaje, aparecerá aquí con su color de ruta y ubicación en vivo.
            </div>
          ) : (
            camiones.map((cam) => {
              const badge = getBadgeSenal(cam.estadoSenal);
              const seguido = ticketSeguidoId === cam.controlRutaId;
              const tieneGps = cam.ultimaLatitud != null && cam.ultimaLongitud != null;
              const paradasAll = Array.isArray(cam.paradas) ? cam.paradas : [];
              const fincasRecogidas = paradasAll.filter((p) => p.recolectada);
              const fincasFaltantes = paradasAll.filter((p) => !p.recolectada);
              const tieneRutaAsignada = Boolean(
                (cam.rutaLogisticaId && cam.rutaLogisticaId > 0) ||
                  (cam.rutaNombre && cam.rutaNombre.trim().toLowerCase() !== 'ruta libre') ||
                  fincasFaltantes.length > 0
              );
              const totalRuta = Math.max(cam.paradasTotalesRuta || 0, fincasRecogidas.length + fincasFaltantes.length);
              const pctAvance = totalRuta > 0 ? Math.min(100, Math.round((fincasRecogidas.length / totalRuta) * 100)) : 0;
              const abiertoFincas = Boolean(fincasExpandidas[cam.controlRutaId]);

              return (
                <div
                  key={cam.controlRutaId}
                  onClick={() => seleccionarCamion(cam)}
                  style={{
                    cursor: 'pointer',
                    borderRadius: '13px',
                    padding: '10px 11px',
                    border: seguido ? `2px solid ${cam.colorHex}` : '1px solid #e2e8f0',
                    borderLeft: `5px solid ${cam.colorHex}`,
                    background: seguido ? '#f0f9ff' : '#f8fafc',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                    <div style={{ fontSize: '13px', fontWeight: 900, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {cam.camionPlaca ? `${cam.camionPlaca} · ` : ''}
                      {cam.choferNombre}
                    </div>
                    <span
                      style={{
                        background: badge.bg,
                        color: badge.text,
                        fontSize: '9.5px',
                        fontWeight: 900,
                        padding: '2px 7px',
                        borderRadius: '999px',
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                      }}
                    >
                      ● {badge.label}
                    </span>
                  </div>

                  {/* Ruta Logística destacada + Litros */}
                  <div style={{ marginTop: '5px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 800,
                          padding: '2px 7px',
                          borderRadius: '6px',
                          background: tieneRutaAsignada ? '#e0f2fe' : '#f1f5f9',
                          color: tieneRutaAsignada ? '#0369a1' : '#64748b',
                          border: `1px solid ${tieneRutaAsignada ? '#bae6fd' : '#e2e8f0'}`,
                        }}
                      >
                        🗺️ {cam.rutaNombre || 'Ruta Libre'}
                      </span>
                      <span style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 700 }}>
                        #{cam.controlRutaId}
                      </span>
                    </div>
                    <span style={{ color: '#059669', fontSize: '12px', fontWeight: 900 }}>
                      {cam.totalLitrosFinca.toLocaleString('es-VE')} L
                    </span>
                  </div>

                  {/* Avance rápido: Recogidas vs Faltantes */}
                  <div style={{ marginTop: '6px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '10.5px', fontWeight: 800, gap: '6px' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ color: '#059669' }}>✅ {fincasRecogidas.length} recogida(s)</span>
                        {tieneRutaAsignada && (
                          <span style={{ color: fincasFaltantes.length > 0 ? '#d97706' : '#059669' }}>
                            · {fincasFaltantes.length > 0 ? `⏳ ${fincasFaltantes.length} faltan` : '✓ Ruta completa'}
                          </span>
                        )}
                      </div>
                      <span style={{ color: '#64748b', fontWeight: 700 }}>
                        {cam.estadoSenal === 'POR_INICIAR' ? 'Aún no sale' : formatHaceCuanto(cam.segundosDesdeUltimaSenal)}
                      </span>
                    </div>
                    {tieneRutaAsignada && totalRuta > 0 && (
                      <div style={{ marginTop: '4px', height: '5px', borderRadius: '99px', background: '#e2e8f0', overflow: 'hidden' }}>
                        <div
                          style={{
                            width: `${pctAvance}%`,
                            height: '100%',
                            background: pctAvance >= 100 ? '#10b981' : cam.colorHex,
                            borderRadius: '99px',
                            transition: 'width 0.3s ease',
                          }}
                        />
                      </div>
                    )}
                  </div>

                  {/* Acciones rápidas: Ver Fincas + Seguir en mapa */}
                  <div style={{ marginTop: '7px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
                    {(fincasRecogidas.length > 0 || fincasFaltantes.length > 0) ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFincasExpandidas((prev) => ({
                            ...prev,
                            [cam.controlRutaId]: !prev[cam.controlRutaId],
                          }));
                        }}
                        style={{
                          background: abiertoFincas ? '#0f172a' : '#ffffff',
                          color: abiertoFincas ? '#f8fafc' : '#334155',
                          border: '1px solid #cbd5e1',
                          borderRadius: '7px',
                          padding: '2px 8px',
                          fontSize: '10.5px',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        📋 {abiertoFincas ? 'Ocultar fincas' : `Fincas (${fincasRecogidas.length}/${totalRuta || fincasRecogidas.length})`}
                      </button>
                    ) : (
                      <span style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                        <MapPin size={10} color={cam.colorHex} /> {cam.distanciaEstimadaKm} km
                      </span>
                    )}

                    {tieneGps && (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '10.5px',
                          fontWeight: 800,
                          color: seguido ? '#ffffff' : cam.colorHex,
                          background: seguido ? cam.colorHex : '#ffffff',
                          border: `1px solid ${cam.colorHex}`,
                          borderRadius: '7px',
                          padding: '2px 8px',
                        }}
                      >
                        <Crosshair size={11} />
                        {seguido ? 'Siguiendo camión' : 'Seguir en mapa'}
                      </span>
                    )}
                  </div>

                  {/* Lista rápida desplegable de fincas recogidas y faltantes */}
                  {abiertoFincas && (fincasRecogidas.length > 0 || fincasFaltantes.length > 0) && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        marginTop: '8px',
                        paddingTop: '8px',
                        borderTop: '1px dashed #cbd5e1',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                      }}
                    >
                      {fincasRecogidas.length > 0 && (
                        <div>
                          <div style={{ fontSize: '10px', fontWeight: 900, color: '#047857', marginBottom: '4px', textTransform: 'uppercase' }}>
                            ✅ Recogidas ({fincasRecogidas.length})
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                            {fincasRecogidas.map((f) => (
                              <span
                                key={`rec_${cam.controlRutaId}_${f.fincaId}`}
                                style={{
                                  fontSize: '10px',
                                  fontWeight: 700,
                                  background: '#dcfce7',
                                  color: '#166534',
                                  border: '1px solid #bbf7d0',
                                  padding: '2px 6px',
                                  borderRadius: '6px',
                                }}
                              >
                                {f.fincaNombre} · {Number(f.litros || 0).toLocaleString('es-VE')} L
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {fincasFaltantes.length > 0 && (
                        <div>
                          <div style={{ fontSize: '10px', fontWeight: 900, color: '#b45309', marginBottom: '4px', textTransform: 'uppercase' }}>
                            ⏳ Faltan por recoger ({fincasFaltantes.length})
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                            {fincasFaltantes.map((f) => (
                              <span
                                key={`pen_${cam.controlRutaId}_${f.fincaId}`}
                                style={{
                                  fontSize: '10px',
                                  fontWeight: 700,
                                  background: '#fef3c7',
                                  color: '#92400e',
                                  border: '1px solid #fde68a',
                                  padding: '2px 6px',
                                  borderRadius: '6px',
                                }}
                              >
                                {f.fincaNombre}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
