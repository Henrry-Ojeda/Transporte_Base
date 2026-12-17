import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { toast } from 'sonner';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Clock,
  Crosshair,
  ExternalLink,
  Layers,
  Navigation,
  Plus,
  Route,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { SearchableSelect, type SelectOption } from '@/components/common/SearchableSelect';
import type { FincaMapaDto } from '@/api/mapaRutas.api';
import type { CompaniaDto } from '@/types';

export interface RutaLogisticaBasica {
  id: number;
  nombre: string;
  color?: string;
}

interface Props {
  fincas: FincaMapaDto[];
  companias: CompaniaDto[];
  rutasLogistica: RutaLogisticaBasica[];
}

interface ParadaPlan {
  uid: string;
  tipo: 'FINCA' | 'RECEPTORIA' | 'COMPANIA' | 'COORDENADA';
  refId?: number;
  nombre: string;
  detalle?: string;
  latitud: number;
  longitud: number;
  litrosEstimados?: number;
}

interface OsrmStep {
  distance: number;
  duration: number;
  name?: string;
  ref?: string;
  maneuver?: {
    type?: string;
    modifier?: string;
    exit?: number;
  };
}

interface OsrmLeg {
  distance: number;
  duration: number;
  summary?: string;
  steps?: OsrmStep[];
}

interface RutaAlternativaCalculada {
  index: number;
  distanciaKm: number;
  duracionMinBase: number;
  resumenVia: string;
  coords: [number, number][];
  legs: Array<{ distanciaKm: number; duracionMinBase: number; pasos: OsrmStep[] }>;
  esLineaRectaFallback?: boolean;
}

type ModoPlanificador = 'multi' | 'ab';
type PerfilVelocidad = 'normal' | 'cisterna' | 'rural';

const FACTOR_TIEMPO: Record<PerfilVelocidad, { label: string; factor: number; desc: string }> = {
  normal: { label: '🚗 Estándar', factor: 1.0, desc: 'Tiempo base OSRM' },
  cisterna: { label: '🚛 Cisterna (+25%)', factor: 1.25, desc: 'Camión cisterna cargado' },
  rural: { label: '🚜 Rural (+45%)', factor: 1.45, desc: 'Vía agrícola / pesada' },
};

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatDuracion = (minutos: number): string => {
  const m = Math.max(1, Math.round(minutos));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h} h` : `${h} h ${rem} min`;
};

const formatDistanciaPaso = (metros: number): string => {
  if (metros < 1000) return `${Math.round(metros)} m`;
  return `${(metros / 1000).toFixed(1)} km`;
};

const haversineKm = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const parseCoordsText = (raw: string): { lat: number; lng: number } | null => {
  const clean = raw.trim().replace(/[()]/g, '');
  const match = clean.match(/(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
};

const traducirManiobra = (step: OsrmStep): string => {
  const tipo = step.maneuver?.type || '';
  const mod = step.maneuver?.modifier || '';
  const calle = [step.name, step.ref].filter(Boolean).join(' / ').trim();
  const hacia = calle ? ` por ${calle}` : '';

  const modEs: Record<string, string> = {
    left: 'a la izquierda',
    right: 'a la derecha',
    'sharp left': 'cerrado a la izquierda',
    'sharp right': 'cerrado a la derecha',
    'slight left': 'levemente a la izquierda',
    'slight right': 'levemente a la derecha',
    straight: 'recto',
    uturn: 'en U',
  };
  const dir = modEs[mod] || '';

  switch (tipo) {
    case 'depart':
      return `Sal${hacia || ' desde el punto de inicio'}`;
    case 'arrive':
      return 'Llegaste al destino';
    case 'turn':
      return `Gira ${dir || 'en la intersección'}${calle ? ` hacia ${calle}` : ''}`;
    case 'new name':
    case 'continue':
      return `Continúa ${dir || 'recto'}${hacia}`;
    case 'merge':
      return `Incorpórate ${dir}${hacia}`;
    case 'on ramp':
    case 'off ramp':
      return `Toma el acceso ${dir}${hacia}`;
    case 'fork':
      return `En la bifurcación mantente ${dir}${hacia}`;
    case 'roundabout':
    case 'rotary':
      return `En la redoma toma la salida ${step.maneuver?.exit || 1}${hacia}`;
    case 'end of road':
      return `Al final de la vía gira ${dir}${hacia}`;
    default:
      return calle ? `Sigue por ${calle}` : 'Continúa por la vía';
  }
};

const createCatalogFincaIcon = (color: string, nombre: string, ordenSeleccion?: number) =>
  L.divIcon({
    className: 'tz-plan-finca-marker',
    html: `<div style="display:flex;align-items:center;gap:4px;cursor:pointer;">
      <div style="width:${ordenSeleccion ? 26 : 15}px;height:${ordenSeleccion ? 26 : 15}px;border-radius:50%;background:${ordenSeleccion ? '#7c3aed' : color};border:2.5px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,.42);display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:900;font-size:${ordenSeleccion ? 11 : 9}px;">
        ${ordenSeleccion ?? ''}
      </div>
      <span style="background:${ordenSeleccion ? 'rgba(91,33,182,.94)' : 'rgba(15,23,42,.84)'};color:#ffffff;font-size:10px;font-weight:700;padding:1.5px 6px;border-radius:5px;white-space:nowrap;border:1px solid ${ordenSeleccion ? '#c4b5fd' : 'rgba(255,255,255,.15)'};">
        ${escapeHtml(nombre)}
      </span>
    </div>`,
    iconSize: [26, 26],
    iconAnchor: [ordenSeleccion ? 13 : 7, ordenSeleccion ? 13 : 7],
  });

const createCatalogCompaniaIcon = (nombre: string, esPrincipal: boolean, ordenSeleccion?: number) =>
  L.divIcon({
    className: 'tz-plan-compania-marker',
    html: `<div style="display:flex;flex-direction:column;align-items:center;cursor:pointer;">
      <div style="position:relative;width:${esPrincipal ? 34 : 28}px;height:${esPrincipal ? 34 : 28}px;border-radius:10px;background:${esPrincipal ? '#059669' : '#4f46e5'};border:2.5px solid ${ordenSeleccion ? '#f59e0b' : esPrincipal ? '#fbbf24' : '#ffffff'};box-shadow:0 4px 12px rgba(0,0,0,.42);display:flex;align-items:center;justify-content:center;font-size:${esPrincipal ? 17 : 14}px;">
        ${esPrincipal ? '🏭' : '🏢'}
        ${ordenSeleccion ? `<span style="position:absolute;top:-8px;right:-8px;width:19px;height:19px;border-radius:50%;background:#7c3aed;color:#fff;border:2px solid #fff;font-size:10px;font-weight:900;display:flex;align-items:center;justify-content:center;">${ordenSeleccion}</span>` : ''}
      </div>
      <span style="margin-top:2px;background:${esPrincipal ? 'rgba(6,78,59,.95)' : 'rgba(30,27,75,.92)'};color:#fff;border:1px solid ${esPrincipal ? '#34d399' : '#818cf8'};font-size:9.5px;font-weight:800;padding:1.5px 6px;border-radius:5px;white-space:nowrap;">
        ${esPrincipal ? 'RECEPTORÍA • ' : ''}${escapeHtml(nombre)}
      </span>
    </div>`,
    iconSize: [34, 46],
    iconAnchor: [17, 17],
  });

const createPointPinIcon = (letra: string, color: string, nombre: string) =>
  L.divIcon({
    className: 'tz-plan-ab-pin',
    html: `<div style="display:flex;flex-direction:column;align-items:center;">
      <div style="width:32px;height:32px;border-radius:50% 50% 50% 0;background:${color};border:3px solid #ffffff;box-shadow:0 4px 12px rgba(0,0,0,.45);transform:rotate(-45deg);display:flex;align-items:center;justify-content:center;">
        <span style="transform:rotate(45deg);color:#ffffff;font-weight:900;font-size:13px;">${escapeHtml(letra)}</span>
      </div>
      <span style="margin-top:4px;background:rgba(15,23,42,.92);color:#ffffff;border:1.5px solid ${color};font-size:10px;font-weight:800;padding:2px 7px;border-radius:6px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.35);">
        ${escapeHtml(nombre)}
      </span>
    </div>`,
    iconSize: [32, 52],
    iconAnchor: [16, 32],
  });

const createRouteBadgeIcon = (texto: string, esActiva: boolean, esMasRapida: boolean) =>
  L.divIcon({
    className: 'tz-route-float-badge',
    html: `<div style="background:${esActiva ? '#0f172a' : 'rgba(255,255,255,.96)'};color:${esActiva ? '#ffffff' : '#334155'};border:2px solid ${esActiva ? (esMasRapida ? '#10b981' : '#3b82f6') : '#94a3b8'};border-radius:999px;padding:3px 9px;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 3px 10px rgba(0,0,0,.28);cursor:pointer;">
      ${escapeHtml(texto)}
    </div>`,
    iconSize: [130, 26],
    iconAnchor: [65, 13],
  });

export const PlanificadorRutasMapPanel: React.FC<Props> = ({ fincas, companias, rutasLogistica }) => {
  const [modo, setModo] = useState<ModoPlanificador>('multi');
  const [perfil, setPerfil] = useState<PerfilVelocidad>('cisterna');
  const [modoSatelite, setModoSatelite] = useState(false);
  const [clicLibreMapa, setClicLibreMapa] = useState(true);
  const [mostrarCatalogo, setMostrarCatalogo] = useState(true);

  // Modo Multi-Finca
  const [paradas, setParadas] = useState<ParadaPlan[]>([]);
  const [selectorPunto, setSelectorPunto] = useState('');
  const [selectorRutaRapida, setSelectorRutaRapida] = useState('');
  const [coordManualInput, setCoordManualInput] = useState('');
  const [coordManualNombre, setCoordManualNombre] = useState('');

  // Modo A -> B (Vía más rápida)
  const [puntoA, setPuntoA] = useState<ParadaPlan | null>(null);
  const [puntoB, setPuntoB] = useState<ParadaPlan | null>(null);
  const [coordAInput, setCoordAInput] = useState('');
  const [coordBInput, setCoordBInput] = useState('');
  const [selA, setSelA] = useState('');
  const [selB, setSelB] = useState('');

  // Resultados de rutas OSRM
  const [calculando, setCalculando] = useState(false);
  const [optimizando, setOptimizando] = useState(false);
  const [rutasCalculadas, setRutasCalculadas] = useState<RutaAlternativaCalculada[]>([]);
  const [rutaActivaIdx, setRutaActivaIdx] = useState(0);
  const [mostrarIndicaciones, setMostrarIndicaciones] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const catalogLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const pinsLayerRef = useRef<L.LayerGroup | null>(null);
  const osmLayerRef = useRef<L.TileLayer | null>(null);
  const satLayerRef = useRef<L.TileLayer | null>(null);
  const initialFitRef = useRef(false);

  const fincasGeo = useMemo(
    () =>
      fincas.filter(
        (f) => f.latitud != null && f.longitud != null && Number.isFinite(Number(f.latitud)) && Number(f.latitud) !== 0
      ),
    [fincas]
  );

  const companiasGeo = useMemo(
    () =>
      companias.filter(
        (c) => c.latitud != null && c.longitud != null && Number.isFinite(Number(c.latitud)) && Number(c.latitud) !== 0
      ),
    [companias]
  );

  const receptoriaPrincipalGeo = useMemo(
    () => companiasGeo.find((c) => c.esPrincipal) || null,
    [companiasGeo]
  );

  const catalogoOpciones = useMemo(() => {
    const items: Array<{ value: string; label: string; parada: Omit<ParadaPlan, 'uid'> }> = [];
    companiasGeo.forEach((c) => {
      items.push({
        value: `compania:${c.id}`,
        label: `${c.esPrincipal ? '🏭 Receptoría Principal' : '🏢 Compañía'}: ${c.nombre}`,
        parada: {
          tipo: c.esPrincipal ? 'RECEPTORIA' : 'COMPANIA',
          refId: c.id,
          nombre: c.nombre,
          detalle: c.esPrincipal ? 'Receptoría Principal' : c.direccion || 'Compañía / Planta',
          latitud: Number(c.latitud),
          longitud: Number(c.longitud),
        },
      });
    });
    fincasGeo.forEach((f) => {
      items.push({
        value: `finca:${f.id}`,
        label: `🏡 ${f.nombre}${f.rutaNombre ? ` (${f.rutaNombre})` : ''}`,
        parada: {
          tipo: 'FINCA',
          refId: f.id,
          nombre: f.nombre,
          detalle: f.rutaNombre || f.propietario || 'Finca registrada',
          latitud: Number(f.latitud),
          longitud: Number(f.longitud),
          litrosEstimados: Number(f.promedioLitrosDiarios || 0),
        },
      });
    });
    return items;
  }, [companiasGeo, fincasGeo]);

  const selectOptions: SelectOption[] = useMemo(
    () => catalogoOpciones.map((o) => ({ value: o.value, label: o.label })),
    [catalogoOpciones]
  );

  const rutasRapidasOptions: SelectOption[] = useMemo(
    () =>
      rutasLogistica.map((r) => {
        const count = fincasGeo.filter((f) => Number(f.rutaId || 0) === Number(r.id)).length;
        return { value: String(r.id), label: `🗺️ ${r.nombre} (${count} fincas con GPS)` };
      }),
    [rutasLogistica, fincasGeo]
  );

  const factorTiempo = FACTOR_TIEMPO[perfil].factor;

  const puntosActivosParaCalculo = useMemo(() => {
    if (modo === 'ab') {
      const list: ParadaPlan[] = [];
      if (puntoA) list.push(puntoA);
      if (puntoB) list.push(puntoB);
      return list;
    }
    return paradas;
  }, [modo, puntoA, puntoB, paradas]);

  const calcularRutasOSRM = useCallback(
    async (puntos: ParadaPlan[], conAlternativas: boolean) => {
      if (puntos.length < 2) {
        setRutasCalculadas([]);
        setRutaActivaIdx(0);
        return;
      }

      setCalculando(true);
      try {
        const coordsStr = puntos.map((p) => `${p.longitud},${p.latitud}`).join(';');
        const altParam = conAlternativas && puntos.length === 2 ? 'alternatives=3&' : 'alternatives=false&';
        const url = `https://router.project-osrm.org/route/v1/driving/${coordsStr}?${altParam}steps=true&overview=full&geometries=geojson`;
        const resp = await fetch(url);
        const json = await resp.json();

        if (json.code === 'Ok' && Array.isArray(json.routes) && json.routes.length > 0) {
          const ordenadas: RutaAlternativaCalculada[] = json.routes
            .map((rt: any, idx: number) => {
              const legsRaw: OsrmLeg[] = Array.isArray(rt.legs) ? rt.legs : [];
              const resumenVia =
                legsRaw
                  .map((l) => l.summary)
                  .filter(Boolean)
                  .join(' → ') || `Vía #${idx + 1}`;
              return {
                index: idx,
                distanciaKm: Number((Number(rt.distance || 0) / 1000).toFixed(2)),
                duracionMinBase: Number(rt.duration || 0) / 60,
                resumenVia,
                coords: (rt.geometry?.coordinates || []).map((c: [number, number]) => [c[1], c[0]] as [number, number]),
                legs: legsRaw.map((l) => ({
                  distanciaKm: Number((Number(l.distance || 0) / 1000).toFixed(2)),
                  duracionMinBase: Number(l.duration || 0) / 60,
                  pasos: Array.isArray(l.steps) ? l.steps : [],
                })),
              };
            })
            .sort((a: RutaAlternativaCalculada, b: RutaAlternativaCalculada) => a.duracionMinBase - b.duracionMinBase);

          setRutasCalculadas(ordenadas);
          setRutaActivaIdx(0);
        } else {
          // Fallback Haversine en línea recta si no hay vía mapeada
          let distTotal = 0;
          const legsFallback: RutaAlternativaCalculada['legs'] = [];
          for (let i = 0; i < puntos.length - 1; i++) {
            const d = Number(
              haversineKm(puntos[i].latitud, puntos[i].longitud, puntos[i + 1].latitud, puntos[i + 1].longitud).toFixed(2)
            );
            distTotal += d;
            legsFallback.push({ distanciaKm: d, duracionMinBase: (d / 45) * 60, pasos: [] });
          }
          setRutasCalculadas([
            {
              index: 0,
              distanciaKm: Number(distTotal.toFixed(2)),
              duracionMinBase: (distTotal / 45) * 60,
              resumenVia: 'Línea recta referencial (sin carretera mapeada en zona rural)',
              coords: puntos.map((p) => [p.latitud, p.longitud]),
              legs: legsFallback,
              esLineaRectaFallback: true,
            },
          ]);
          setRutaActivaIdx(0);
          toast.warning('Zona sin carretera mapeada en OSM: mostrando distancia referencial en línea recta.');
        }
      } catch {
        toast.error('No se pudo conectar al motor de rutas OSRM. Intenta de nuevo.');
      } finally {
        setCalculando(false);
      }
    },
    []
  );

  // Recalcular automáticamente al cambiar puntos o modo
  useEffect(() => {
    if (puntosActivosParaCalculo.length < 2) {
      setRutasCalculadas([]);
      setRutaActivaIdx(0);
      return;
    }
    const timer = window.setTimeout(() => {
      calcularRutasOSRM(puntosActivosParaCalculo, modo === 'ab');
    }, 220);
    return () => window.clearTimeout(timer);
  }, [puntosActivosParaCalculo, modo, calcularRutasOSRM]);

  const optimizarOrdenMasRapido = async () => {
    if (paradas.length < 3) {
      toast.info('Agrega al menos 3 paradas para optimizar el orden más rápido.');
      return;
    }
    setOptimizando(true);
    try {
      const ultimaEsPlanta =
        paradas[paradas.length - 1].tipo === 'RECEPTORIA' || paradas[paradas.length - 1].tipo === 'COMPANIA';
      const coordsStr = paradas.map((p) => `${p.longitud},${p.latitud}`).join(';');
      const destParam = ultimaEsPlanta ? '&destination=last' : '';
      const url = `https://router.project-osrm.org/trip/v1/driving/${coordsStr}?source=first${destParam}&roundtrip=false&overview=false`;
      const resp = await fetch(url);
      const json = await resp.json();

      if (json.code === 'Ok' && Array.isArray(json.waypoints) && json.waypoints.length === paradas.length) {
        const kmAntes = rutasCalculadas[0]?.distanciaKm ?? 0;
        const minAntes = (rutasCalculadas[0]?.duracionMinBase ?? 0) * factorTiempo;

        const ordenados = json.waypoints
          .map((wp: any, origIdx: number) => ({ origIdx, tripIdx: Number(wp.waypoint_index ?? origIdx) }))
          .sort((a: any, b: any) => a.tripIdx - b.tripIdx)
          .map((x: any) => paradas[x.origIdx]);

        const kmNuevo = Number((Number(json.trips?.[0]?.distance || 0) / 1000).toFixed(2));
        const minNuevo = (Number(json.trips?.[0]?.duration || 0) / 60) * factorTiempo;

        setParadas(ordenados);

        if (kmAntes > 0 && kmAntes - kmNuevo > 0.2) {
          toast.success(
            `Orden optimizado ⚡ Ahorras ${(kmAntes - kmNuevo).toFixed(1)} km y ~${Math.max(1, Math.round(minAntes - minNuevo))} min`
          );
        } else {
          toast.success('Orden optimizado para la ruta más rápida ⚡');
        }
      } else {
        toast.warning('No se pudo optimizar el orden automáticamente para estos puntos.');
      }
    } catch {
      toast.error('Error consultando optimizador OSRM');
    } finally {
      setOptimizando(false);
    }
  };

  const toggleParadaDesdeMapa = useCallback(
    (item: Omit<ParadaPlan, 'uid'>) => {
      if (modo === 'ab') {
        const nueva: ParadaPlan = { ...item, uid: `ab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` };
        setPuntoA((prevA) => {
          if (!prevA) {
            setCoordAInput(`${nueva.latitud}, ${nueva.longitud}`);
            toast.success(`🟢 Origen A: ${nueva.nombre}`);
            return nueva;
          }
          setPuntoB(nueva);
          setCoordBInput(`${nueva.latitud}, ${nueva.longitud}`);
          toast.success(`🔴 Destino B: ${nueva.nombre}`);
          return prevA;
        });
        return;
      }

      setParadas((prev) => {
        const yaExisteIdx = prev.findIndex(
          (p) =>
            (item.refId && p.refId === item.refId && p.tipo === item.tipo) ||
            (Math.abs(p.latitud - item.latitud) < 0.00001 && Math.abs(p.longitud - item.longitud) < 0.00001)
        );
        if (yaExisteIdx >= 0) {
          toast.info(`Quitada parada: ${item.nombre}`);
          return prev.filter((_, i) => i !== yaExisteIdx);
        }
        return [
          ...prev,
          { ...item, uid: `${item.tipo}_${item.refId || Date.now()}_${Math.random().toString(36).slice(2, 6)}` },
        ];
      });
    },
    [modo]
  );

  // Refs para el evento click del mapa sin recrear Leaflet
  const modoRef = useRef(modo);
  const clicLibreRef = useRef(clicLibreMapa);
  const puntoARef = useRef(puntoA);
  const puntoBRef = useRef(puntoB);
  useEffect(() => {
    modoRef.current = modo;
    clicLibreRef.current = clicLibreMapa;
    puntoARef.current = puntoA;
    puntoBRef.current = puntoB;
  }, [modo, clicLibreMapa, puntoA, puntoB]);

  // Inicializar Leaflet
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [10.05, -72.55],
      zoom: 10,
      zoomControl: true,
    });

    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    const sat = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, attribution: '&copy; Esri Satellite' }
    );

    const catalogGroup = L.layerGroup().addTo(map);
    const routeGroup = L.layerGroup().addTo(map);
    const pinsGroup = L.layerGroup().addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));

      if (modoRef.current === 'ab') {
        const nueva: ParadaPlan = {
          uid: `coord_${Date.now()}`,
          tipo: 'COORDENADA',
          nombre: !puntoARef.current ? 'Origen (Mapa)' : 'Destino (Mapa)',
          detalle: `${lat}, ${lng}`,
          latitud: lat,
          longitud: lng,
        };
        if (!puntoARef.current) {
          setPuntoA(nueva);
          setCoordAInput(`${lat}, ${lng}`);
          setSelA('');
          toast.success(`🟢 Origen A fijado (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
        } else if (!puntoBRef.current) {
          setPuntoB(nueva);
          setCoordBInput(`${lat}, ${lng}`);
          setSelB('');
          toast.success(`🔴 Destino B fijado — calculando vía más rápida...`);
        } else {
          // Si ya existen A y B, mover Destino B al nuevo clic
          setPuntoB({ ...nueva, nombre: 'Destino (Mapa)' });
          setCoordBInput(`${lat}, ${lng}`);
          setSelB('');
          toast.info(`🔴 Destino B movido a (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
        }
        return;
      }

      if (clicLibreRef.current) {
        setParadas((prev) => [
          ...prev,
          {
            uid: `coord_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            tipo: 'COORDENADA',
            nombre: `Punto #${prev.length + 1}`,
            detalle: `${lat}, ${lng}`,
            latitud: lat,
            longitud: lng,
          },
        ]);
      }
    });

    mapRef.current = map;
    osmLayerRef.current = osm;
    satLayerRef.current = sat;
    catalogLayerRef.current = catalogGroup;
    routeLayerRef.current = routeGroup;
    pinsLayerRef.current = pinsGroup;

    const t = window.setTimeout(() => map.invalidateSize(), 200);
    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
      catalogLayerRef.current = null;
      routeLayerRef.current = null;
      pinsLayerRef.current = null;
    };
  }, []);

  // Cambiar capa Satélite / OSM
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !osmLayerRef.current || !satLayerRef.current) return;
    if (modoSatelite) {
      if (map.hasLayer(osmLayerRef.current)) map.removeLayer(osmLayerRef.current);
      if (!map.hasLayer(satLayerRef.current)) satLayerRef.current.addTo(map);
    } else {
      if (map.hasLayer(satLayerRef.current)) map.removeLayer(satLayerRef.current);
      if (!map.hasLayer(osmLayerRef.current)) osmLayerRef.current.addTo(map);
    }
  }, [modoSatelite]);

  // Dibujar catálogo clicable (Fincas + Receptoría Principal + Compañías)
  useEffect(() => {
    const map = mapRef.current;
    const group = catalogLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();
    if (!mostrarCatalogo) return;

    const bounds: L.LatLngExpression[] = [];

    companiasGeo.forEach((c) => {
      const lat = Number(c.latitud);
      const lng = Number(c.longitud);
      bounds.push([lat, lng]);
      const tipo = c.esPrincipal ? 'RECEPTORIA' : 'COMPANIA';
      const idxSel = modo === 'multi' ? paradas.findIndex((p) => p.tipo === tipo && p.refId === c.id) : -1;

      const mk = L.marker([lat, lng], {
        icon: createCatalogCompaniaIcon(c.nombre, Boolean(c.esPrincipal), idxSel >= 0 ? idxSel + 1 : undefined),
        zIndexOffset: c.esPrincipal ? 420 : 320,
      }).addTo(group);

      mk.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        toggleParadaDesdeMapa({
          tipo,
          refId: c.id,
          nombre: c.nombre,
          detalle: c.esPrincipal ? 'Receptoría Principal' : c.direccion || 'Compañía / Planta',
          latitud: lat,
          longitud: lng,
        });
      });
    });

    fincasGeo.forEach((f) => {
      const lat = Number(f.latitud);
      const lng = Number(f.longitud);
      bounds.push([lat, lng]);
      const idxSel = modo === 'multi' ? paradas.findIndex((p) => p.tipo === 'FINCA' && p.refId === f.id) : -1;

      const mk = L.marker([lat, lng], {
        icon: createCatalogFincaIcon(f.rutaColor || '#0d9488', f.nombre, idxSel >= 0 ? idxSel + 1 : undefined),
        zIndexOffset: idxSel >= 0 ? 500 : 120,
      }).addTo(group);

      mk.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        toggleParadaDesdeMapa({
          tipo: 'FINCA',
          refId: f.id,
          nombre: f.nombre,
          detalle: f.rutaNombre || f.propietario || 'Finca registrada',
          latitud: lat,
          longitud: lng,
          litrosEstimados: Number(f.promedioLitrosDiarios || 0),
        });
      });
    });

    if (!initialFitRef.current && bounds.length > 0) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [36, 36], maxZoom: 13 });
      initialFitRef.current = true;
    }
  }, [fincasGeo, companiasGeo, mostrarCatalogo, modo, paradas, toggleParadaDesdeMapa]);

  // Dibujar pines de paradas personalizadas (coordenadas libres o A/B arrastrables)
  useEffect(() => {
    const group = pinsLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (modo === 'ab') {
      if (puntoA) {
        const mkA = L.marker([puntoA.latitud, puntoA.longitud], {
          icon: createPointPinIcon('A', '#059669', `A: ${puntoA.nombre}`),
          draggable: true,
          zIndexOffset: 900,
        }).addTo(group);
        mkA.on('dragend', () => {
          const pos = mkA.getLatLng();
          const lat = Number(pos.lat.toFixed(6));
          const lng = Number(pos.lng.toFixed(6));
          setPuntoA((prev) => (prev ? { ...prev, nombre: 'Origen (Arrastrado)', latitud: lat, longitud: lng, detalle: `${lat}, ${lng}` } : null));
          setCoordAInput(`${lat}, ${lng}`);
        });
      }
      if (puntoB) {
        const mkB = L.marker([puntoB.latitud, puntoB.longitud], {
          icon: createPointPinIcon('B', '#e11d48', `B: ${puntoB.nombre}`),
          draggable: true,
          zIndexOffset: 900,
        }).addTo(group);
        mkB.on('dragend', () => {
          const pos = mkB.getLatLng();
          const lat = Number(pos.lat.toFixed(6));
          const lng = Number(pos.lng.toFixed(6));
          setPuntoB((prev) => (prev ? { ...prev, nombre: 'Destino (Arrastrado)', latitud: lat, longitud: lng, detalle: `${lat}, ${lng}` } : null));
          setCoordBInput(`${lat}, ${lng}`);
        });
      }
      return;
    }

    // Modo Multi-Finca: mostrar pines numerados para coordenadas libres o cuando el catálogo esté oculto
    paradas.forEach((p, idx) => {
      if (p.tipo === 'COORDENADA' || !mostrarCatalogo) {
        const mk = L.marker([p.latitud, p.longitud], {
          icon: createPointPinIcon(String(idx + 1), '#7c3aed', p.nombre),
          draggable: p.tipo === 'COORDENADA',
          zIndexOffset: 750,
        }).addTo(group);

        if (p.tipo === 'COORDENADA') {
          mk.on('dragend', () => {
            const pos = mk.getLatLng();
            const lat = Number(pos.lat.toFixed(6));
            const lng = Number(pos.lng.toFixed(6));
            setParadas((prev) =>
              prev.map((item) => (item.uid === p.uid ? { ...item, latitud: lat, longitud: lng, detalle: `${lat}, ${lng}` } : item))
            );
          });
        }
      }
    });
  }, [modo, puntoA, puntoB, paradas, mostrarCatalogo]);

  // Dibujar rutas OSRM (primero alternativas, luego la seleccionada encima)
  useEffect(() => {
    const map = mapRef.current;
    const group = routeLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();
    if (rutasCalculadas.length === 0) return;

    const allBounds: L.LatLngExpression[] = [];

    // 1. Vías alternativas primero (debajo)
    rutasCalculadas.forEach((rt, idx) => {
      if (idx === rutaActivaIdx || rt.coords.length < 2) return;
      const polyAlt = L.polyline(rt.coords, {
        color: '#64748b',
        weight: 5,
        opacity: 0.65,
        dashArray: '8, 8',
      }).addTo(group);

      polyAlt.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        setRutaActivaIdx(idx);
      });

      const mid = rt.coords[Math.floor(rt.coords.length / 2)];
      const badge = L.marker(mid, {
        icon: createRouteBadgeIcon(
          `Vía ${idx + 1}: ${formatDuracion(rt.duracionMinBase * factorTiempo)} • ${rt.distanciaKm} km`,
          false,
          false
        ),
        zIndexOffset: 600,
      }).addTo(group);
      badge.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        setRutaActivaIdx(idx);
      });

      rt.coords.forEach((c) => allBounds.push(c));
    });

    // 2. Vía seleccionada encima con halo de contraste
    const activa = rutasCalculadas[rutaActivaIdx] || rutasCalculadas[0];
    if (activa && activa.coords.length >= 2) {
      L.polyline(activa.coords, {
        color: '#0f172a',
        weight: 9,
        opacity: 0.35,
      }).addTo(group);

      L.polyline(activa.coords, {
        color: activa.esLineaRectaFallback ? '#f59e0b' : rutaActivaIdx === 0 ? '#059669' : '#2563eb',
        weight: 5.5,
        opacity: 0.96,
        dashArray: activa.esLineaRectaFallback ? '10, 8' : undefined,
      }).addTo(group);

      const mid = activa.coords[Math.floor(activa.coords.length / 2)];
      L.marker(mid, {
        icon: createRouteBadgeIcon(
          `${rutaActivaIdx === 0 ? '⚡ ' : ''}${formatDuracion(activa.duracionMinBase * factorTiempo)} • ${activa.distanciaKm} km`,
          true,
          rutaActivaIdx === 0
        ),
        zIndexOffset: 850,
      }).addTo(group);

      activa.coords.forEach((c) => allBounds.push(c));
    }

    if (allBounds.length > 0) {
      map.fitBounds(L.latLngBounds(allBounds), { padding: [46, 46], maxZoom: 15 });
    }
  }, [rutasCalculadas, rutaActivaIdx, factorTiempo]);

  const rutaActiva = rutasCalculadas[rutaActivaIdx] || null;
  const litrosTotalesPlan = useMemo(
    () => paradas.reduce((acc, p) => acc + Number(p.litrosEstimados || 0), 0),
    [paradas]
  );

  const cargarRutaLogisticaCompleta = (rutaIdStr: string) => {
    setSelectorRutaRapida('');
    const rId = Number(rutaIdStr);
    if (!rId) return;
    const fincasDeRuta = fincasGeo.filter((f) => Number(f.rutaId || 0) === rId);
    if (fincasDeRuta.length === 0) {
      toast.warning('Esta ruta logística no tiene fincas con coordenadas GPS asignadas.');
      return;
    }
    const nuevas: ParadaPlan[] = fincasDeRuta.map((f, idx) => ({
      uid: `FINCA_${f.id}_${Date.now()}_${idx}`,
      tipo: 'FINCA',
      refId: f.id,
      nombre: f.nombre,
      detalle: f.rutaNombre || 'Finca de ruta',
      latitud: Number(f.latitud),
      longitud: Number(f.longitud),
      litrosEstimados: Number(f.promedioLitrosDiarios || 0),
    }));
    if (receptoriaPrincipalGeo) {
      nuevas.push({
        uid: `RECEPTORIA_${receptoriaPrincipalGeo.id}_${Date.now()}`,
        tipo: 'RECEPTORIA',
        refId: receptoriaPrincipalGeo.id,
        nombre: receptoriaPrincipalGeo.nombre,
        detalle: 'Destino final • Receptoría Principal',
        latitud: Number(receptoriaPrincipalGeo.latitud),
        longitud: Number(receptoriaPrincipalGeo.longitud),
      });
    }
    setParadas(nuevas);
    toast.success(`Cargadas ${fincasDeRuta.length} finca(s)${receptoriaPrincipalGeo ? ` + ${receptoriaPrincipalGeo.nombre}` : ''}`);
  };

  const agregarCoordenadaManualMulti = () => {
    const parsed = parseCoordsText(coordManualInput);
    if (!parsed) {
      toast.error('Formato inválido. Usa: 10.0584, -72.5532');
      return;
    }
    setParadas((prev) => [
      ...prev,
      {
        uid: `coord_man_${Date.now()}`,
        tipo: 'COORDENADA',
        nombre: coordManualNombre.trim() || `Coordenada #${prev.length + 1}`,
        detalle: `${parsed.lat}, ${parsed.lng}`,
        latitud: parsed.lat,
        longitud: parsed.lng,
      },
    ]);
    setCoordManualInput('');
    setCoordManualNombre('');
  };

  const aplicarCoordManualAB = (cual: 'A' | 'B') => {
    const raw = cual === 'A' ? coordAInput : coordBInput;
    const parsed = parseCoordsText(raw);
    if (!parsed) {
      toast.error('Escribe coordenadas válidas. Ej: 10.0584, -72.5532');
      return;
    }
    const punto: ParadaPlan = {
      uid: `ab_man_${cual}_${Date.now()}`,
      tipo: 'COORDENADA',
      nombre: cual === 'A' ? 'Coordenada Origen' : 'Coordenada Destino',
      detalle: `${parsed.lat}, ${parsed.lng}`,
      latitud: parsed.lat,
      longitud: parsed.lng,
    };
    if (cual === 'A') {
      setPuntoA(punto);
      setSelA('');
    } else {
      setPuntoB(punto);
      setSelB('');
    }
  };

  const usarMiUbicacionComoOrigen = () => {
    if (!navigator.geolocation) {
      toast.error('Tu navegador no soporta geolocalización.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const p: ParadaPlan = {
          uid: `gps_actual_${Date.now()}`,
          tipo: 'COORDENADA',
          nombre: 'Mi ubicación actual',
          detalle: `${lat}, ${lng}`,
          latitud: lat,
          longitud: lng,
        };
        if (modo === 'ab') {
          setPuntoA(p);
          setCoordAInput(`${lat}, ${lng}`);
          setSelA('');
        } else {
          setParadas((prev) => [p, ...prev]);
        }
        toast.success('📍 Ubicación actual agregada como punto de partida');
      },
      () => toast.error('No se pudo obtener tu ubicación GPS actual.'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const moverParada = (idx: number, dir: -1 | 1) => {
    setParadas((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copia = [...prev];
      const [item] = copia.splice(idx, 1);
      copia.splice(target, 0, item);
      return copia;
    });
  };

  const googleMapsUrl = useMemo(() => {
    if (puntosActivosParaCalculo.length < 2) return null;
    const pts = puntosActivosParaCalculo.map((p) => `${p.latitud},${p.longitud}`).join('/');
    return `https://www.google.com/maps/dir/${pts}`;
  }, [puntosActivosParaCalculo]);

  return (
    <div className="space-y-3">
      {/* Barra superior del Planificador */}
      <div className="bg-slate-950 text-white rounded-2xl p-3 border border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex bg-slate-900 p-1 rounded-xl border border-slate-700">
            <button
              type="button"
              onClick={() => {
                setModo('multi');
                setMostrarIndicaciones(false);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                modo === 'multi' ? 'bg-violet-500 text-white shadow' : 'text-slate-300 hover:text-white'
              }`}
            >
              🏡 Trayecto Multi-Finca ({paradas.length})
            </button>
            <button
              type="button"
              onClick={() => setModo('ab')}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                modo === 'ab' ? 'bg-emerald-500 text-slate-950 shadow' : 'text-slate-300 hover:text-white'
              }`}
            >
              ⚡ Punto A → B (Vía Más Rápida)
            </button>
          </div>

          <div className="inline-flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-700">
            {(Object.keys(FACTOR_TIEMPO) as PerfilVelocidad[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setPerfil(k)}
                title={FACTOR_TIEMPO[k].desc}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  perfil === k ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                {FACTOR_TIEMPO[k].label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setMostrarCatalogo((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
              mostrarCatalogo
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            🏡 Fincas y Plantas ({fincasGeo.length + companiasGeo.length})
          </button>
          <button
            type="button"
            onClick={() => setModoSatelite((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold border border-slate-700 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            {modoSatelite ? 'Mapa Calles' : 'Satélite'}
          </button>
        </div>
      </div>

      {/* Layout principal: Mapa grande + Panel lateral interactivo */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_410px] gap-3 items-start">
        {/* Columna Mapa */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-600">
              {modo === 'multi'
                ? '💡 Haz clic en cualquier finca, receptoría, compañía o punto del mapa para ir armando el trayecto.'
                : '💡 Haz clic en el mapa para fijar Origen (A) y Destino (B). Puedes arrastrar los pines A y B para recalcular.'}
            </span>
            {modo === 'multi' && (
              <label className="inline-flex items-center gap-1.5 font-bold text-violet-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clicLibreMapa}
                  onChange={(e) => setClicLibreMapa(e.target.checked)}
                />
                Permitir clic libre en mapa
              </label>
            )}
          </div>
          <div ref={mapContainerRef} className="w-full h-[560px] z-0" />
        </div>

        {/* Columna Controles y Resultados */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3.5 max-h-[605px] overflow-y-auto">
          {/* Resumen KPI del Trayecto */}
          {rutaActiva ? (
            <div className="p-3.5 rounded-xl bg-gradient-to-br from-slate-900 to-slate-800 text-white space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wide text-emerald-400 flex items-center gap-1.5">
                  <Navigation className="w-3.5 h-3.5" />
                  {rutaActiva.esLineaRectaFallback
                    ? 'Distancia Referencial'
                    : rutaActivaIdx === 0
                    ? '⭐ Vía Más Rápida Calculada'
                    : `Vía Alternativa #${rutaActivaIdx + 1}`}
                </span>
                {calculando && <span className="text-[11px] text-sky-300 font-bold">Recalculando...</span>}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="bg-white/10 rounded-lg p-2.5">
                  <div className="text-[10px] text-slate-300 font-semibold uppercase">Distancia Total</div>
                  <div className="text-xl font-black text-white flex items-center gap-1">
                    <Route className="w-4 h-4 text-emerald-400" />
                    {rutaActiva.distanciaKm} km
                  </div>
                </div>
                <div className="bg-white/10 rounded-lg p-2.5">
                  <div className="text-[10px] text-slate-300 font-semibold uppercase">Tiempo Estimado</div>
                  <div className="text-xl font-black text-amber-300 flex items-center gap-1">
                    <Clock className="w-4 h-4 text-amber-300" />
                    {formatDuracion(rutaActiva.duracionMinBase * factorTiempo)}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300 pt-1">
                <span>
                  {modo === 'multi'
                    ? `${paradas.length} paradas${litrosTotalesPlan > 0 ? ` • ~${litrosTotalesPlan.toLocaleString('es-VE')} L/día` : ''}`
                    : rutaActiva.resumenVia}
                </span>
                {googleMapsUrl && (
                  <a
                    href={googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-[11px] no-underline"
                  >
                    Google Maps <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center space-y-1">
              <div className="text-xs font-extrabold text-slate-800">
                {modo === 'multi'
                  ? 'Selecciona 2 o más fincas / paradas'
                  : 'Selecciona Origen (A) y Destino (B)'}
              </div>
              <p className="m-0 text-[11px] text-slate-500">
                {calculando
                  ? 'Calculando trayecto por carretera...'
                  : 'El sistema trazará la carretera real, calculará kilómetros exactos y estimará el tiempo de viaje.'}
              </p>
            </div>
          )}

          {/* CONTROLES MODO A -> B */}
          {modo === 'ab' && (
            <div className="space-y-3">
              {/* Origen A */}
              <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-emerald-900">🟢 Punto A — Origen</span>
                  <button
                    type="button"
                    onClick={usarMiUbicacionComoOrigen}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:text-emerald-900 cursor-pointer"
                  >
                    <Crosshair className="w-3 h-3" /> Mi GPS
                  </button>
                </div>
                <SearchableSelect
                  options={selectOptions}
                  value={selA}
                  onChange={(val) => {
                    setSelA(val || '');
                    const found = catalogoOpciones.find((o) => o.value === val);
                    if (found) {
                      setPuntoA({ ...found.parada, uid: `A_${Date.now()}` });
                      setCoordAInput(`${found.parada.latitud}, ${found.parada.longitud}`);
                    }
                  }}
                  placeholder="Elegir Finca, Receptoría o Compañía..."
                />
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={coordAInput}
                    onChange={(e) => setCoordAInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && aplicarCoordManualAB('A')}
                    placeholder="O pega Lat, Lng (ej: 10.0584, -72.5532)"
                    className="flex-1 h-8 px-2.5 rounded-lg border border-emerald-300 bg-white font-mono text-xs text-slate-800 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => aplicarCoordManualAB('A')}
                    className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Fijar
                  </button>
                </div>
              </div>

              {/* Botón Invertir */}
              <div className="flex justify-center -my-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const tmpP = puntoA;
                    const tmpC = coordAInput;
                    const tmpS = selA;
                    setPuntoA(puntoB);
                    setCoordAInput(coordBInput);
                    setSelA(selB);
                    setPuntoB(tmpP);
                    setCoordBInput(tmpC);
                    setSelB(tmpS);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-[11px] font-bold cursor-pointer"
                  title="Invertir Origen y Destino"
                >
                  <ArrowUpDown className="w-3 h-3" /> Invertir A ⇄ B
                </button>
              </div>

              {/* Destino B */}
              <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-rose-900">🔴 Punto B — Destino</span>
                  {receptoriaPrincipalGeo && (
                    <button
                      type="button"
                      onClick={() => {
                        setPuntoB({
                          uid: `B_rec_${Date.now()}`,
                          tipo: 'RECEPTORIA',
                          refId: receptoriaPrincipalGeo.id,
                          nombre: receptoriaPrincipalGeo.nombre,
                          detalle: 'Receptoría Principal',
                          latitud: Number(receptoriaPrincipalGeo.latitud),
                          longitud: Number(receptoriaPrincipalGeo.longitud),
                        });
                        setCoordBInput(`${receptoriaPrincipalGeo.latitud}, ${receptoriaPrincipalGeo.longitud}`);
                        setSelB(`compania:${receptoriaPrincipalGeo.id}`);
                      }}
                      className="text-[11px] font-bold text-rose-700 hover:text-rose-900 cursor-pointer"
                    >
                      🏭 Ir a Receptoría
                    </button>
                  )}
                </div>
                <SearchableSelect
                  options={selectOptions}
                  value={selB}
                  onChange={(val) => {
                    setSelB(val || '');
                    const found = catalogoOpciones.find((o) => o.value === val);
                    if (found) {
                      setPuntoB({ ...found.parada, uid: `B_${Date.now()}` });
                      setCoordBInput(`${found.parada.latitud}, ${found.parada.longitud}`);
                    }
                  }}
                  placeholder="Elegir Finca, Receptoría o Compañía..."
                />
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={coordBInput}
                    onChange={(e) => setCoordBInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && aplicarCoordManualAB('B')}
                    placeholder="O pega Lat, Lng (ej: 10.3288, -72.3106)"
                    className="flex-1 h-8 px-2.5 rounded-lg border border-rose-300 bg-white font-mono text-xs text-slate-800 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => aplicarCoordManualAB('B')}
                    className="h-8 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Fijar
                  </button>
                </div>
              </div>

              {/* Comparador de Vías (Más rápida vs Alternativas) */}
              {rutasCalculadas.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-800">
                      🛣️ Vías Encontradas ({rutasCalculadas.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPuntoA(null);
                        setPuntoB(null);
                        setCoordAInput('');
                        setCoordBInput('');
                        setSelA('');
                        setSelB('');
                        setRutasCalculadas([]);
                      }}
                      className="text-[11px] font-bold text-rose-600 hover:text-rose-700 cursor-pointer inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" /> Limpiar
                    </button>
                  </div>

                  {rutasCalculadas.map((rt, idx) => {
                    const min = rt.duracionMinBase * factorTiempo;
                    const minBest = rutasCalculadas[0].duracionMinBase * factorTiempo;
                    const diffMin = Math.round(min - minBest);
                    const seleccionada = idx === rutaActivaIdx;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setRutaActivaIdx(idx)}
                        className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer ${
                          seleccionada
                            ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-400'
                            : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-900">
                            {idx === 0 ? '⚡ Vía Más Rápida' : `Vía Alternativa #${idx + 1}`}
                          </span>
                          <span className="text-xs font-black text-emerald-700">
                            {formatDuracion(min)} • {rt.distanciaKm} km
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 flex items-center justify-between">
                          <span className="truncate">{rt.resumenVia}</span>
                          {idx > 0 && diffMin > 0 && (
                            <span className="text-amber-700 font-bold shrink-0 ml-2">+{diffMin} min</span>
                          )}
                        </div>
                      </button>
                    );
                  })}

                  {/* Indicaciones giro a giro */}
                  {rutaActiva && rutaActiva.legs[0]?.pasos?.length > 0 && (
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setMostrarIndicaciones((v) => !v)}
                        className="w-full px-3 py-2 bg-slate-50 hover:bg-slate-100 text-xs font-extrabold text-slate-800 flex items-center justify-between cursor-pointer"
                      >
                        <span>🧭 Indicaciones paso a paso ({rutaActiva.legs[0].pasos.length})</span>
                        <span>{mostrarIndicaciones ? '▲' : '▼'}</span>
                      </button>
                      {mostrarIndicaciones && (
                        <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto bg-white">
                          {rutaActiva.legs[0].pasos.map((step, sIdx) => (
                            <div key={sIdx} className="px-3 py-2 text-xs flex items-start justify-between gap-2">
                              <span className="text-slate-700">
                                <strong className="text-slate-400 mr-1.5">{sIdx + 1}.</strong>
                                {traducirManiobra(step)}
                              </span>
                              {step.distance > 0 && (
                                <span className="font-mono text-[11px] font-bold text-slate-500 shrink-0">
                                  {formatDistanciaPaso(step.distance)}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* CONTROLES MODO MULTI-FINCA */}
          {modo === 'multi' && (
            <div className="space-y-3">
              {/* Cargar Ruta Logística completa o añadir parada individual */}
              <div className="space-y-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Agregar Finca, Receptoría o Compañía
                  </label>
                  <SearchableSelect
                    options={selectOptions}
                    value={selectorPunto}
                    onChange={(val) => {
                      setSelectorPunto('');
                      const found = catalogoOpciones.find((o) => o.value === val);
                      if (found) toggleParadaDesdeMapa(found.parada);
                    }}
                    placeholder="Buscar finca o planta para añadir al trayecto..."
                  />
                </div>

                {rutasRapidasOptions.length > 0 && (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      O cargar Ruta Logística completa
                    </label>
                    <SearchableSelect
                      options={rutasRapidasOptions}
                      value={selectorRutaRapida}
                      onChange={(val) => val && cargarRutaLogisticaCompleta(val)}
                      placeholder="Elegir una ruta logística..."
                    />
                  </div>
                )}

                {/* Pegar coordenada manual */}
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-700 flex items-center justify-between">
                    <span>📍 Agregar Coordenada Manual</span>
                    <button
                      type="button"
                      onClick={usarMiUbicacionComoOrigen}
                      className="text-sky-700 hover:underline font-bold cursor-pointer inline-flex items-center gap-1"
                    >
                      <Crosshair className="w-3 h-3" /> Mi GPS
                    </button>
                  </div>
                  <div className="grid grid-cols-[1fr_auto] gap-1.5">
                    <input
                      type="text"
                      value={coordManualInput}
                      onChange={(e) => setCoordManualInput(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && agregarCoordenadaManualMulti()}
                      placeholder="10.0584, -72.5532"
                      className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white font-mono text-xs outline-none"
                    />
                    <button
                      type="button"
                      onClick={agregarCoordenadaManualMulti}
                      className="h-8 px-2.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Añadir
                    </button>
                  </div>
                  <input
                    type="text"
                    value={coordManualNombre}
                    onChange={(e) => setCoordManualNombre(e.target.value)}
                    placeholder="Nombre opcional (ej: Cruce Machiques)"
                    className="w-full h-7 px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] outline-none"
                  />
                </div>
              </div>

              {/* Acciones rápidas sobre el trayecto */}
              {paradas.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {paradas.length >= 3 && (
                    <button
                      type="button"
                      disabled={optimizando || calculando}
                      onClick={optimizarOrdenMasRapido}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-extrabold shadow-xs cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {optimizando ? 'Optimizando...' : 'Optimizar Orden Más Rápido'}
                    </button>
                  )}
                  {receptoriaPrincipalGeo &&
                    !paradas.some((p) => p.tipo === 'RECEPTORIA' && p.refId === receptoriaPrincipalGeo.id) && (
                      <button
                        type="button"
                        onClick={() =>
                          setParadas((prev) => [
                            ...prev,
                            {
                              uid: `REC_${Date.now()}`,
                              tipo: 'RECEPTORIA',
                              refId: receptoriaPrincipalGeo.id,
                              nombre: receptoriaPrincipalGeo.nombre,
                              detalle: 'Destino final • Receptoría Principal',
                              latitud: Number(receptoriaPrincipalGeo.latitud),
                              longitud: Number(receptoriaPrincipalGeo.longitud),
                            },
                          ])
                        }
                        className="px-2.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer"
                      >
                        + 🏭 Receptoría
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => {
                      setParadas([]);
                      setRutasCalculadas([]);
                    }}
                    className="px-2.5 py-2 rounded-xl bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 text-xs font-bold cursor-pointer inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Limpiar
                  </button>
                </div>
              )}

              {/* Lista ordenada de paradas + desglose tramo a tramo */}
              {paradas.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-extrabold text-slate-600 uppercase">
                    Secuencia del Trayecto ({paradas.length})
                  </div>
                  {paradas.map((p, idx) => {
                    const tramoSiguiente = rutaActiva?.legs?.[idx];
                    return (
                      <React.Fragment key={p.uid}>
                        <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-6 h-6 rounded-full text-white text-xs font-black flex items-center justify-center shrink-0 ${
                                p.tipo === 'RECEPTORIA'
                                  ? 'bg-emerald-600'
                                  : p.tipo === 'COMPANIA'
                                  ? 'bg-indigo-600'
                                  : 'bg-violet-600'
                              }`}
                            >
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold text-slate-900 truncate">
                                {p.tipo === 'RECEPTORIA' ? '🏭 ' : p.tipo === 'COMPANIA' ? '🏢 ' : p.tipo === 'FINCA' ? '🏡 ' : '📍 '}
                                {p.nombre}
                              </div>
                              <div className="text-[10.5px] text-slate-500 truncate">
                                {p.detalle || `${p.latitud}, ${p.longitud}`}
                                {p.litrosEstimados ? ` • ~${p.litrosEstimados} L/d` : ''}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moverParada(idx, -1)}
                              className="p-1 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                              title="Subir"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === paradas.length - 1}
                              onClick={() => moverParada(idx, 1)}
                              className="p-1 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                              title="Bajar"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setParadas((prev) => prev.filter((x) => x.uid !== p.uid))}
                              className="p-1 rounded-lg bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                              title="Quitar"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {tramoSiguiente && idx < paradas.length - 1 && (
                          <div className="pl-4 flex items-center gap-2 text-[11px] font-bold text-emerald-700">
                            <span className="text-slate-300">│</span>
                            <span>
                              ↓ {tramoSiguiente.distanciaKm} km • ~{formatDuracion(tramoSiguiente.duracionMinBase * factorTiempo)}
                            </span>
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
