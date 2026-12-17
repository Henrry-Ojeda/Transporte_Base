import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { toast } from 'sonner';
import {
  MapPin,
  Route,
  Truck,
  AlertTriangle,
  Navigation,
  Layers,
  RefreshCw,
  Clock,
  ShieldCheck,
  Edit3,
  X,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { mapaRutasApi, type CruceRutasDto, type FincaMapaDto, type ViajeGpsResumenDto } from '@/api/mapaRutas.api';
import { operacionesApi } from '@/api/operaciones.api';
import { catalogosApi } from '@/api/catalogos.api';
import type { CompaniaDto } from '@/types';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect, type SelectOption } from '@/components/common/SearchableSelect';
import { CamionSelect, ChoferSelect } from '@/components/selectors';
import { LeafletMapPicker } from '@/components/maps/LeafletMapPicker';
import { FlotaEnVivoMapPanel } from '@/components/maps/FlotaEnVivoMapPanel';
import { PlanificadorRutasMapPanel } from '@/components/maps/PlanificadorRutasMapPanel';
import { useAuthStore } from '@/stores/authStore';
import { useModulePermissions } from '@/hooks/useModulePermissions';

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatHoy = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const formatHace7Dias = () => {
  const d = new Date();
  d.setDate(d.getDate() - 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const createCircleMarkerIcon = (color: string, label?: string) =>
  L.divIcon({
    className: 'custom-finca-marker',
    html: `<div style="display:flex;align-items:center;gap:4px;">
      <div style="width:14px;height:14px;border-radius:50%;background:${color};border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.4);"></div>
      ${label ? `<span style="background:rgba(15,23,42,.82);color:#fff;font-size:10px;font-weight:700;padding:1px 5px;border-radius:4px;white-space:nowrap;">${label}</span>` : ''}
    </div>`,
    iconSize: [18, 18],
    iconAnchor: [7, 7],
  });

const createCrossIcon = () =>
  L.divIcon({
    className: 'custom-cross-marker',
    html: `<div style="width:24px;height:24px;border-radius:50%;background:#f59e0b;border:2.5px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:900;font-size:13px;">✕</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });

const createCompaniaHistIcon = (nombre: string, esPrincipal: boolean) =>
  L.divIcon({
    className: 'custom-compania-marker',
    html: `<div style="display:flex;flex-direction:column;align-items:center;">
      <div style="width:${esPrincipal ? 32 : 26}px;height:${esPrincipal ? 32 : 26}px;border-radius:9px;background:${esPrincipal ? '#059669' : '#4f46e5'};border:2.5px solid ${esPrincipal ? '#fbbf24' : '#ffffff'};box-shadow:0 3px 10px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;font-size:${esPrincipal ? 16 : 13}px;">
        ${esPrincipal ? '🏭' : '🏢'}
      </div>
      <span style="margin-top:2px;background:${esPrincipal ? 'rgba(6,78,59,.94)' : 'rgba(30,27,75,.92)'};color:#fff;border:1px solid ${esPrincipal ? '#34d399' : '#818cf8'};font-size:9.5px;font-weight:800;padding:1px 6px;border-radius:5px;white-space:nowrap;">
        ${esPrincipal ? 'RECEPTORÍA • ' : ''}${escapeHtml(nombre)}
      </span>
    </div>`,
    iconSize: [34, 44],
    iconAnchor: [17, 17],
  });

export const MapaRutasPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { hasTenantModule } = useAuthStore();

  const [fechaDesde, setFechaDesde] = useState(formatHace7Dias);
  const [fechaHasta, setFechaHasta] = useState(formatHoy);
  const [rutaId, setRutaId] = useState<string>('');
  const [camionId, setCamionId] = useState<string>('');
  const [choferId, setChoferId] = useState<string>('');

  const [mostrarFincas, setMostrarFincas] = useState(true);
  const [mostrarCompanias, setMostrarCompanias] = useState(true);
  const [mostrarViajes, setMostrarViajes] = useState(true);
  const [mostrarCruces, setMostrarCruces] = useState(true);
  const [modoSatelite, setModoSatelite] = useState(false);

  const [vistaMapa, setVistaMapa] = useState<'envivo' | 'planificador' | 'historico'>('envivo');
  const [tabActiva, setTabActiva] = useState<'viajes' | 'fincas' | 'companias' | 'cruces' | 'simulador'>('viajes');
  const [viajeSeleccionado, setViajeSeleccionado] = useState<ViajeGpsResumenDto | null>(null);
  const [rutaOsrmInfo, setRutaOsrmInfo] = useState<{ distanciaKm: number; duracionMin: number } | null>(null);
  const [calculandoOsrm, setCalculandoOsrm] = useState(false);

  const [puntoSimuladorSel, setPuntoSimuladorSel] = useState<string>('');
  const [puntosSimulador, setPuntosSimulador] = useState<
    Array<{ uid: string; nombre: string; latitud: number; longitud: number; detalle: string }>
  >([]);

  const [fincaEditando, setFincaEditando] = useState<FincaMapaDto | null>(null);
  const [companiaEditando, setCompaniaEditando] = useState<CompaniaDto | null>(null);
  const [editLat, setEditLat] = useState<number | null>(null);
  const [editLng, setEditLng] = useState<number | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersGroupRef = useRef<L.LayerGroup | null>(null);
  const osrmLayerRef = useRef<L.Polyline | null>(null);
  const osmLayerRef = useRef<L.TileLayer | null>(null);
  const satLayerRef = useRef<L.TileLayer | null>(null);

  useEffect(() => {
    if (vistaMapa === 'historico' && mapRef.current) {
      const t = window.setTimeout(() => mapRef.current?.invalidateSize(), 120);
      return () => window.clearTimeout(t);
    }
  }, [vistaMapa]);

  const { data: rutasLogistica = [] } = useQuery({
    queryKey: ['rutas-logistica-mapa'],
    queryFn: () => operacionesApi.getRutasLogistica(),
  });

  const { data: companiasLista = [] } = useQuery<CompaniaDto[]>({
    queryKey: ['companias-mapa-hist'],
    queryFn: () => catalogosApi.getCompanias(true),
    enabled: hasTenantModule('MOD_MAPA_RUTAS'),
  });

  const rutasOptions: SelectOption[] = useMemo(
    () => [
      { value: '', label: 'Todas las Rutas Logísticas' },
      ...(Array.isArray(rutasLogistica) ? rutasLogistica : []).map((r: any) => ({
        value: String(r.id),
        label: r.nombre,
      })),
    ],
    [rutasLogistica]
  );

  const { data: analisis, isLoading, refetch } = useQuery({
    queryKey: ['mapa-rutas-analisis', fechaDesde, fechaHasta, rutaId, camionId, choferId],
    queryFn: () =>
      mapaRutasApi.obtenerAnalisis({
        fechaDesde,
        fechaHasta,
        rutaId: rutaId ? Number(rutaId) : undefined,
        camionId: camionId ? Number(camionId) : undefined,
        choferId: choferId ? Number(choferId) : undefined,
      }),
    enabled: hasTenantModule('MOD_MAPA_RUTAS'),
  });

  const { canEdit } = useModulePermissions('RUTAS-PLANIFICACION');
  const { canEdit: canEditCompanias } = useModulePermissions('COMPANIAS');
  const guardarCoordsMutation = useMutation({
    mutationFn: ({ id, lat, lng }: { id: number; lat: number; lng: number }) =>
      mapaRutasApi.actualizarCoordenadasFinca(id, { latitud: lat, longitud: lng }),
    onSuccess: () => {
      toast.success('Coordenadas de finca actualizadas');
      setFincaEditando(null);
      queryClient.invalidateQueries({ queryKey: ['mapa-rutas-analisis'] });
      queryClient.invalidateQueries({ queryKey: ['fincas'] });
    },
    onError: () => toast.error('No se pudieron guardar las coordenadas'),
  });

  const guardarCoordsCompaniaMutation = useMutation({
    mutationFn: ({ compania, lat, lng }: { compania: CompaniaDto; lat: number; lng: number }) =>
      catalogosApi.actualizarCompania(compania.id, {
        nombre: compania.nombre,
        precioLitroUSD: compania.precioCompraLitroUSD ?? compania.precioLitroUSD ?? 0,
        activo: compania.activo,
        esPrincipal: compania.esPrincipal,
        latitud: lat,
        longitud: lng,
        limpiarCoordenadas: false,
      }),
    onSuccess: () => {
      toast.success('Coordenadas de compañía / receptoría actualizadas');
      setCompaniaEditando(null);
      queryClient.invalidateQueries({ queryKey: ['companias-mapa-hist'] });
      queryClient.invalidateQueries({ queryKey: ['companias-mapa-live'] });
      queryClient.invalidateQueries({ queryKey: ['companias'] });
    },
    onError: () => toast.error('No se pudieron guardar las coordenadas de la compañía'),
  });

  // Inicializar mapa OpenStreetMap al abrir la vista Histórica
  useEffect(() => {
    if (vistaMapa !== 'historico') return;
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [8.62, -71.15],
      zoom: 8,
    });

    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    });
    const sat = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, attribution: '&copy; Esri World Imagery' }
    );

    osm.addTo(map);
    osmLayerRef.current = osm;
    satLayerRef.current = sat;
    layersGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    setTimeout(() => map.invalidateSize(), 200);

    return () => {
      map.remove();
      mapRef.current = null;
      layersGroupRef.current = null;
      osmLayerRef.current = null;
      satLayerRef.current = null;
    };
  }, [vistaMapa]);

  // Cambiar capa OSM / Satélite
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !osmLayerRef.current || !satLayerRef.current) return;
    if (modoSatelite) {
      map.removeLayer(osmLayerRef.current);
      satLayerRef.current.addTo(map);
    } else {
      map.removeLayer(satLayerRef.current);
      osmLayerRef.current.addTo(map);
    }
  }, [modoSatelite, vistaMapa]);

  // Renderizar capas en el mapa
  useEffect(() => {
    const map = mapRef.current;
    const group = layersGroupRef.current;
    if (!map || !group || !analisis) return;

    group.clearLayers();
    const bounds: L.LatLngExpression[] = [];

    if (mostrarFincas) {
      analisis.fincas
        .filter((f) => f.latitud != null && f.longitud != null)
        .forEach((f) => {
          const latlng: [number, number] = [Number(f.latitud), Number(f.longitud)];
          bounds.push(latlng);
          const color = f.rutaColor || '#0d9488';
          const marker = L.marker(latlng, { icon: createCircleMarkerIcon(color, escapeHtml(f.nombre)) });
          marker.bindPopup(`
            <div style="min-width:190px;font-family:sans-serif;">
              <div style="font-weight:800;font-size:13px;color:#0f172a;">${escapeHtml(f.nombre)}</div>
              <div style="font-size:11px;color:#475569;margin-top:2px;">Propietario: <b>${escapeHtml(f.propietario || '-')}</b></div>
              <div style="font-size:11px;color:#475569;">Ruta: <b style="color:${escapeHtml(color)}">${escapeHtml(f.rutaNombre || 'Sin ruta')}</b></div>
              <div style="font-size:11px;color:#475569;">Promedio: <b>${Number(f.promedioLitrosDiarios || 0)} L/día</b></div>
              <div style="font-size:10px;color:#64748b;margin-top:4px;">${Number(f.latitud)}, ${Number(f.longitud)}</div>
            </div>
          `);
          marker.addTo(group);
        });
    }

    if (mostrarCompanias) {
      companiasLista
        .filter((c) => c.latitud != null && c.longitud != null && Number(c.latitud) !== 0)
        .forEach((c) => {
          const latlng: [number, number] = [Number(c.latitud), Number(c.longitud)];
          bounds.push(latlng);
          const esPrincipal = Boolean(c.esPrincipal);
          const marker = L.marker(latlng, {
            icon: createCompaniaHistIcon(c.nombre, esPrincipal),
            zIndexOffset: esPrincipal ? 450 : 350,
          });
          marker.bindPopup(`
            <div style="min-width:195px;font-family:sans-serif;">
              <div style="font-weight:800;font-size:13px;color:${esPrincipal ? '#065f46' : '#312e81'};">${esPrincipal ? '🏭' : '🏢'} ${escapeHtml(c.nombre)}</div>
              <div style="font-size:10.5px;font-weight:800;color:${esPrincipal ? '#059669' : '#4f46e5'};margin-top:2px;">${esPrincipal ? 'RECEPTORÍA PRINCIPAL' : 'COMPAÑÍA / PLANTA'}</div>
              ${c.direccion ? `<div style="font-size:11px;color:#475569;margin-top:2px;">${escapeHtml(c.direccion)}</div>` : ''}
              <div style="font-size:10px;color:#64748b;margin-top:4px;font-family:monospace;">${Number(c.latitud).toFixed(6)}, ${Number(c.longitud).toFixed(6)}</div>
              <a href="https://www.google.com/maps?q=${Number(c.latitud)},${Number(c.longitud)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:4px;font-size:11px;font-weight:700;color:#0284c7;text-decoration:none;">Abrir en Google Maps ↗</a>
            </div>
          `);
          marker.addTo(group);
        });
    }

    if (mostrarViajes) {
      analisis.viajes.forEach((v) => {
        if (!v.puntos || v.puntos.length === 0) return;
        const coords: [number, number][] = v.puntos.map((p) => [Number(p.latitud), Number(p.longitud)]);
        coords.forEach((c) => bounds.push(c));

        const isSelected = viajeSeleccionado?.controlRutaId === v.controlRutaId;
        const poly = L.polyline(coords, {
          color: isSelected ? '#dc2626' : v.rutaColor || '#2563eb',
          weight: isSelected ? 5 : 3,
          opacity: isSelected ? 0.95 : 0.75,
        });
        poly.bindPopup(`
          <div style="font-family:sans-serif;">
            <div style="font-weight:800;font-size:13px;">Ticket #${Number(v.controlRutaId)} (${escapeHtml(v.estado)})</div>
            <div style="font-size:11px;">Chofer: <b>${escapeHtml(v.choferNombre)}</b></div>
            <div style="font-size:11px;">Camión: <b>${escapeHtml(v.camionPlaca || 'N/A')}</b></div>
            <div style="font-size:11px;">Distancia GPS: <b>${Number(v.distanciaEstimadaKm || 0)} km</b> • ${Number(v.duracionMinutos || 0)} min</div>
          </div>
        `);
        poly.addTo(group);

        v.puntos.forEach((p, idx) => {
          const ptColor = p.evento === 'REGISTRO_LITROS' ? '#16a34a' : idx === 0 ? '#2563eb' : '#64748b';
          const circle = L.circleMarker([Number(p.latitud), Number(p.longitud)], {
            radius: p.evento === 'REGISTRO_LITROS' ? 6 : 4,
            color: '#fff',
            weight: 1.5,
            fillColor: ptColor,
            fillOpacity: 0.95,
          });
          circle.bindPopup(`
            <div style="font-family:sans-serif;font-size:11px;">
              <b>Ticket #${Number(v.controlRutaId)}</b> — ${escapeHtml(p.evento)}<br/>
              ${p.fincaNombre ? `Finca: <b>${escapeHtml(p.fincaNombre)}</b><br/>` : ''}
              Hora: ${escapeHtml(new Date(p.fechaHoraDispositivo).toLocaleString())}
            </div>
          `);
          circle.addTo(group);
        });
      });
    }

    if (mostrarCruces) {
      analisis.cruces.forEach((c) => {
        const latlng: [number, number] = [Number(c.latitud), Number(c.longitud)];
        bounds.push(latlng);
        const m = L.marker(latlng, { icon: createCrossIcon() });
        m.bindPopup(`
          <div style="font-family:sans-serif;">
            <div style="font-weight:800;color:#b45309;font-size:12px;">Punto de Cruce entre Rutas</div>
            <div style="font-size:11px;margin-top:3px;">${escapeHtml(c.descripcion)}</div>
          </div>
        `);
        m.addTo(group);
      });
    }

    if (bounds.length > 0 && !viajeSeleccionado && puntosSimulador.length === 0) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [36, 36], maxZoom: 14 });
    }

    if (puntosSimulador.length > 0) {
      puntosSimulador.forEach((p, idx) => {
        const iconSim = L.divIcon({
          className: 'custom-sim-marker',
          html: `<div style="display:flex;align-items:center;gap:4px;"><div style="width:24px;height:24px;border-radius:50%;background:#9333ea;border:2.5px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:900;font-size:11px;">${idx + 1}</div><span style="background:rgba(88,28,135,.9);color:#fff;font-size:10px;font-weight:700;padding:1px 6px;border-radius:4px;white-space:nowrap;">${escapeHtml(p.nombre)}</span></div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        });
        L.marker([p.latitud, p.longitud], { icon: iconSim })
          .bindPopup(`<b>Parada #${idx + 1}: ${escapeHtml(p.nombre)}</b><br/>${escapeHtml(p.detalle)}`)
          .addTo(group);
      });
    }
  }, [vistaMapa, analisis, mostrarFincas, mostrarCompanias, companiasLista, mostrarViajes, mostrarCruces, viajeSeleccionado, puntosSimulador]);

  const puntosDisponiblesSimulador = useMemo(() => {
    const optsPuntosGps: Array<{ value: string; label: string; nombre: string; latitud: number; longitud: number; detalle: string }> = [];
    companiasLista.forEach((c) => {
      if (c.latitud != null && c.longitud != null && Number(c.latitud) !== 0) {
        optsPuntosGps.push({
          value: `compania:${c.id}`,
          label: `${c.esPrincipal ? '🏭 Receptoría Principal' : '🏢 Compañía'}: ${c.nombre}`,
          nombre: c.nombre,
          latitud: Number(c.latitud),
          longitud: Number(c.longitud),
          detalle: c.esPrincipal ? 'Receptoría Principal' : 'Compañía / Planta',
        });
      }
    });
    (analisis?.fincas || []).forEach((f) => {
      if (f.latitud != null && f.longitud != null) {
        optsPuntosGps.push({
          value: `finca:${f.id}`,
          label: `🏡 Finca: ${f.nombre}${f.rutaNombre ? ` (${f.rutaNombre})` : ''}`,
          nombre: f.nombre,
          latitud: Number(f.latitud),
          longitud: Number(f.longitud),
          detalle: f.rutaNombre || 'Finca registrada',
        });
      }
    });
    (analisis?.viajes || []).forEach((v) => {
      (v.puntos || []).forEach((p, idx) => {
        optsPuntosGps.push({
          value: `viaje:${v.controlRutaId}:${idx}`,
          label: `📍 Ticket #${v.controlRutaId} (${v.fecha}) • Pto #${idx + 1} (${v.choferNombre}${p.fincaNombre ? ` - ${p.fincaNombre}` : ''})`,
          nombre: p.fincaNombre || `Ticket #${v.controlRutaId} Pto #${idx + 1}`,
          latitud: Number(p.latitud),
          longitud: Number(p.longitud),
          detalle: `Ticket #${v.controlRutaId} (${v.fecha}) • ${v.choferNombre}`,
        });
      });
    });
    return optsPuntosGps;
  }, [analisis, companiasLista]);

  const simuladorSelectOptions: SelectOption[] = useMemo(
    () => puntosDisponiblesSimulador.map((p) => ({ value: p.value, label: p.label })),
    [puntosDisponiblesSimulador]
  );

  const agregarPuntoSimulador = (val: string) => {
    setPuntoSimuladorSel('');
    const encontrado = puntosDisponiblesSimulador.find((p) => p.value === val);
    if (!encontrado) return;
    setPuntosSimulador((prev) => [
      ...prev,
      {
        uid: `${val}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        nombre: encontrado.nombre,
        latitud: encontrado.latitud,
        longitud: encontrado.longitud,
        detalle: encontrado.detalle,
      },
    ]);
  };

  const moverPuntoSimulador = (idx: number, dir: -1 | 1) => {
    setPuntosSimulador((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copia = [...prev];
      const [item] = copia.splice(idx, 1);
      copia.splice(target, 0, item);
      return copia;
    });
  };

  const trazarPuntosOSRM = async (
    puntos: Array<{ latitud: number; longitud: number }>,
    viajeRef?: ViajeGpsResumenDto | null
  ) => {
    if (!puntos || puntos.length < 2) {
      toast.info('Se necesitan al menos 2 puntos GPS para calcular la ruta en carretera');
      return;
    }
    setViajeSeleccionado(viajeRef ?? null);
    setCalculandoOsrm(true);
    setRutaOsrmInfo(null);

    try {
      const coordsStr = puntos.map((p) => `${p.longitud},${p.latitud}`).join(';');
      const resp = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${coordsStr}?overview=full&geometries=geojson`
      );
      const json = await resp.json();
      if (json.code === 'Ok' && json.routes?.length > 0) {
        const route = json.routes[0];
        const latlngs: [number, number][] = route.geometry.coordinates.map((c: [number, number]) => [c[1], c[0]]);
        if (osrmLayerRef.current && mapRef.current) {
          mapRef.current.removeLayer(osrmLayerRef.current);
        }
        if (mapRef.current) {
          osrmLayerRef.current = L.polyline(latlngs, {
            color: '#9333ea',
            weight: 5,
            dashArray: '8, 6',
          }).addTo(mapRef.current);
          mapRef.current.fitBounds(osrmLayerRef.current.getBounds(), { padding: [40, 40] });
        }
        setRutaOsrmInfo({
          distanciaKm: Number((route.distance / 1000).toFixed(2)),
          duracionMin: Math.round(route.duration / 60),
        });
        toast.success('Ruta real por carretera calculada con OSRM');
      } else {
        toast.warning('OSRM no pudo trazar carretera entre estos puntos');
      }
    } catch {
      toast.error('Error consultando servicio gratuito OSRM');
    } finally {
      setCalculandoOsrm(false);
    }
  };

  const calcularRutaCarreteraOSRM = async (viaje: ViajeGpsResumenDto) => {
    await trazarPuntosOSRM(viaje.puntos || [], viaje);
  };

  const viajesCols: ColumnDef<ViajeGpsResumenDto>[] = [
    {
      header: 'Ticket',
      accessorKey: 'controlRutaId',
      cell: (row) => <span className="font-bold text-slate-800">#{row.controlRutaId}</span>,
    },
    {
      header: 'Fecha',
      accessorKey: 'fecha',
      cell: (row) => <span>{String(row.fecha).slice(0, 10)}</span>,
    },
    { header: 'Chofer', accessorKey: 'choferNombre' },
    { header: 'Camión', accessorKey: 'camionPlaca', cell: (row) => row.camionPlaca || '-' },
    { header: 'Ruta', accessorKey: 'rutaNombre', cell: (row) => row.rutaNombre || 'Modo Libre' },
    { header: 'Puntos', accessorKey: 'cantidadPuntos' },
    {
      header: 'Dist. (km)',
      accessorKey: 'distanciaEstimadaKm',
      cell: (row) => <span className="font-semibold text-teal-700">{row.distanciaEstimadaKm} km</span>,
    },
    {
      header: 'Tiempo',
      accessorKey: 'duracionMinutos',
      cell: (row) => <span>{row.duracionMinutos} min</span>,
    },
    {
      header: 'Acción',
      accessorKey: 'controlRutaId',
      cell: (row) => (
        <button
          type="button"
          onClick={() => calcularRutaCarreteraOSRM(row)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-50 text-purple-700 border border-purple-200 text-xs font-semibold hover:bg-purple-100"
        >
          <Navigation className="w-3.5 h-3.5" />
          Trazar Carretera
        </button>
      ),
    },
  ];

  const fincasCols: ColumnDef<FincaMapaDto>[] = [
    { header: 'Finca', accessorKey: 'nombre' },
    { header: 'Propietario', accessorKey: 'propietario' },
    { header: 'Ruta', accessorKey: 'rutaNombre', cell: (row) => row.rutaNombre || 'Sin ruta' },
    {
      header: 'Coordenadas',
      accessorKey: 'latitud',
      cell: (row) =>
        row.latitud != null && row.longitud != null ? (
          <span className="text-xs font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
            {row.latitud}, {row.longitud}
          </span>
        ) : (
          <span className="text-xs text-amber-700 bg-amber-50 px-2 py-0.5 rounded font-semibold">Sin GPS</span>
        ),
    },
    {
      header: 'Ubicar',
      accessorKey: 'id',
      cell: (row) =>
        canEdit ? (
          <button
            type="button"
            onClick={() => {
              setFincaEditando(row);
              setEditLat(row.latitud ?? null);
              setEditLng(row.longitud ?? null);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-50 text-teal-700 border border-teal-200 text-xs font-semibold hover:bg-teal-100"
          >
            <Edit3 className="w-3.5 h-3.5" />
            Fijar en Mapa
          </button>
        ) : (
          <span className="text-xs text-slate-400">Solo lectura</span>
        ),
    },
  ];

  const crucesCols: ColumnDef<CruceRutasDto>[] = [
    { header: 'Ruta A', accessorKey: 'rutaANombre' },
    { header: 'Ruta B', accessorKey: 'rutaBNombre' },
    {
      header: 'Proximidad',
      accessorKey: 'distanciaEntrePuntosMetros',
      cell: (row) => <span className="font-semibold text-amber-700">{row.distanciaEntrePuntosMetros} m</span>,
    },
    { header: 'Detalle', accessorKey: 'descripcion' },
    {
      header: 'Ver',
      accessorKey: 'latitud',
      cell: (row) => (
        <button
          type="button"
          onClick={() => mapRef.current?.setView([row.latitud, row.longitud], 15)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 text-xs font-semibold hover:bg-amber-100"
        >
          <MapPin className="w-3.5 h-3.5" />
          Centrar
        </button>
      ),
    },
  ];

  const fincasGeoCount = analisis?.fincas.filter((f) => f.latitud != null && f.longitud != null).length ?? 0;
  const companiasGeoCount = companiasLista.filter((c) => c.latitud != null && c.longitud != null && Number(c.latitud) !== 0).length;

  const companiasCols: ColumnDef<CompaniaDto>[] = [
    {
      header: 'Compañía / Receptoría',
      accessorKey: 'nombre',
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-bold text-slate-900">{row.nombre}</span>
          {row.esPrincipal && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300">
              🏭 RECEPTORÍA PRINCIPAL
            </span>
          )}
        </div>
      ),
    },
    {
      header: 'Dirección',
      accessorKey: 'direccion',
      cell: (row) => <span className="text-xs text-slate-600">{row.direccion || '—'}</span>,
    },
    {
      header: 'Coordenadas GPS',
      accessorKey: 'latitud',
      cell: (row) =>
        row.latitud != null && row.longitud != null ? (
          <a
            href={`https://www.google.com/maps?q=${row.latitud},${row.longitud}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-mono font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-lg"
          >
            <MapPin className="w-3 h-3" />
            {Number(row.latitud).toFixed(5)}, {Number(row.longitud).toFixed(5)}
          </a>
        ) : (
          <span className="text-xs font-semibold text-amber-600">Sin GPS</span>
        ),
    },
    {
      header: 'Acciones',
      accessorKey: 'id',
      cell: (row) => (
        <div className="flex items-center gap-1.5">
          {row.latitud != null && row.longitud != null && (
            <button
              type="button"
              onClick={() => mapRef.current?.setView([Number(row.latitud), Number(row.longitud)], 15)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 text-sky-700 border border-sky-200 text-xs font-semibold hover:bg-sky-100"
            >
              <MapPin className="w-3.5 h-3.5" /> Centrar
            </button>
          )}
          {(canEdit || canEditCompanias) && (
            <button
              type="button"
              onClick={() => {
                setCompaniaEditando(row);
                setEditLat(row.latitud != null ? Number(row.latitud) : null);
                setEditLng(row.longitud != null ? Number(row.longitud) : null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-50 text-teal-700 border border-teal-200 text-xs font-semibold hover:bg-teal-100"
            >
              <Edit3 className="w-3.5 h-3.5" /> Fijar GPS
            </button>
          )}
        </div>
      ),
    },
  ];
  const distanciaTotalKm =
    analisis?.viajes.reduce((acc, v) => acc + (v.distanciaEstimadaKm || 0), 0).toFixed(1) ?? '0.0';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
            <MapPin className="w-6 h-6 text-teal-600" />
            Mapa de Rutas &amp; GPS en Vivo
          </h1>
          <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            GPS obligatorio y continuo mientras el ticket esté ABIERTO; se desactiva automáticamente al cerrar/despachar.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex bg-slate-900 p-1 rounded-xl border border-slate-700">
            <button
              type="button"
              onClick={() => setVistaMapa('envivo')}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition ${
                vistaMapa === 'envivo'
                  ? 'bg-emerald-500 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              🛰️ Flota en Vivo
            </button>
            <button
              type="button"
              onClick={() => setVistaMapa('planificador')}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition ${
                vistaMapa === 'planificador'
                  ? 'bg-violet-500 text-white shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              🧭 Planificador &amp; Rutas
            </button>
            <button
              type="button"
              onClick={() => setVistaMapa('historico')}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition ${
                vistaMapa === 'historico'
                  ? 'bg-sky-400 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              📊 Histórico, Fincas y Cruces
            </button>
          </div>
          {vistaMapa === 'historico' && (
            <button
              type="button"
              onClick={() => refetch()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-600 text-white text-xs font-bold hover:bg-teal-700"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
              Actualizar
            </button>
          )}
        </div>
      </div>

      {vistaMapa === 'envivo' && (
        <FlotaEnVivoMapPanel
          rutaId={rutaId ? Number(rutaId) : undefined}
          camionId={camionId ? Number(camionId) : undefined}
          choferId={choferId ? Number(choferId) : undefined}
        />
      )}

      {vistaMapa === 'planificador' && (
        <PlanificadorRutasMapPanel
          fincas={analisis?.fincas ?? []}
          companias={companiasLista}
          rutasLogistica={Array.isArray(rutasLogistica) ? rutasLogistica : []}
        />
      )}

      <div style={{ display: vistaMapa === 'historico' ? 'block' : 'none' }} className="space-y-4">

      {/* Filtros */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-3 bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm">
        <div>
          <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Desde</label>
          <input
            type="date"
            value={fechaDesde}
            onChange={(e) => setFechaDesde(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Hasta</label>
          <input
            type="date"
            value={fechaHasta}
            onChange={(e) => setFechaHasta(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Ruta Logística</label>
          <SearchableSelect options={rutasOptions} value={rutaId} onChange={(v) => setRutaId(v || '')} placeholder="Todas..." />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Camión</label>
          <CamionSelect value={camionId ? Number(camionId) : undefined} onChange={(v) => setCamionId(v ? String(v) : '')} />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Chofer</label>
          <ChoferSelect value={choferId ? Number(choferId) : undefined} onChange={(v) => setChoferId(v ? String(v) : '')} />
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200">
          <div className="text-xs text-slate-500 font-semibold flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-teal-600" /> Fincas con GPS
          </div>
          <div className="text-xl font-extrabold text-slate-900 mt-1">
            {fincasGeoCount} <span className="text-xs font-normal text-slate-400">/ {analisis?.fincas.length ?? 0}</span>
          </div>
        </div>
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200">
          <div className="text-xs text-slate-500 font-semibold flex items-center gap-1.5">
            <Truck className="w-4 h-4 text-blue-600" /> Recorridos Capturados
          </div>
          <div className="text-xl font-extrabold text-slate-900 mt-1">{analisis?.viajes.length ?? 0}</div>
        </div>
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200">
          <div className="text-xs text-slate-500 font-semibold flex items-center gap-1.5">
            <Route className="w-4 h-4 text-emerald-600" /> Distancia Total GPS
          </div>
          <div className="text-xl font-extrabold text-slate-900 mt-1">{distanciaTotalKm} km</div>
        </div>
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200">
          <div className="text-xs text-slate-500 font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-500" /> Cruces de Rutas
          </div>
          <div className="text-xl font-extrabold text-slate-900 mt-1">{analisis?.cruces.length ?? 0}</div>
        </div>
      </div>

      {/* Controles de Capas + Mapa */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg bg-slate-100 cursor-pointer">
              <input type="checkbox" checked={mostrarFincas} onChange={(e) => setMostrarFincas(e.target.checked)} />
              Fincas
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-900 border border-emerald-200 cursor-pointer">
              <input type="checkbox" checked={mostrarCompanias} onChange={(e) => setMostrarCompanias(e.target.checked)} />
              🏭 Compañías / Receptoría ({companiasGeoCount}/{companiasLista.length})
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg bg-slate-100 cursor-pointer">
              <input type="checkbox" checked={mostrarViajes} onChange={(e) => setMostrarViajes(e.target.checked)} />
              Recorridos GPS
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg bg-slate-100 cursor-pointer">
              <input type="checkbox" checked={mostrarCruces} onChange={(e) => setMostrarCruces(e.target.checked)} />
              Cruces entre Rutas
            </label>
          </div>
          <div className="flex items-center gap-2">
            {rutaOsrmInfo && (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-lg bg-purple-50 text-purple-700 border border-purple-200">
                <Clock className="w-3.5 h-3.5" />
                Carretera OSRM: {rutaOsrmInfo.distanciaKm} km • ~{rutaOsrmInfo.duracionMin} min
              </span>
            )}
            {calculandoOsrm && <span className="text-xs text-purple-600 font-semibold">Calculando carretera...</span>}
            <button
              type="button"
              onClick={() => setModoSatelite(!modoSatelite)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-semibold hover:bg-slate-900"
            >
              <Layers className="w-3.5 h-3.5" />
              {modoSatelite ? 'OpenStreetMap' : 'Vista Satélite'}
            </button>
          </div>
        </div>

        <div ref={mapContainerRef} className="w-full h-[460px] rounded-xl border border-slate-300 z-0" />
      </div>

      {/* Tablas */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
          <button
            type="button"
            onClick={() => setTabActiva('viajes')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${tabActiva === 'viajes' ? 'bg-teal-600 text-white' : 'bg-slate-100 text-slate-600'}`}
          >
            Recorridos de Viajes ({analisis?.viajes.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setTabActiva('fincas')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${tabActiva === 'fincas' ? 'bg-teal-600 text-white' : 'bg-slate-100 text-slate-600'}`}
          >
            Fincas & Coordenadas ({analisis?.fincas.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setTabActiva('companias')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${tabActiva === 'companias' ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'}`}
          >
            🏭 Compañías & Receptoría ({companiasGeoCount}/{companiasLista.length})
          </button>
          <button
            type="button"
            onClick={() => setTabActiva('cruces')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${tabActiva === 'cruces' ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-600'}`}
          >
            Cruces entre Rutas ({analisis?.cruces.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setTabActiva('simulador')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 ${tabActiva === 'simulador' ? 'bg-purple-600 text-white' : 'bg-purple-50 text-purple-700 border border-purple-200'}`}
          >
            <Navigation className="w-3.5 h-3.5" />
            Estudio / Trazar Multi-Punto ({puntosSimulador.length})
          </button>
        </div>

        {tabActiva === 'viajes' && (
          <DataTable data={analisis?.viajes ?? []} columns={viajesCols} searchPlaceholder="Buscar ticket, chofer o camión..." exportFileName="recorridos_gps" />
        )}
        {tabActiva === 'fincas' && (
          <DataTable data={analisis?.fincas ?? []} columns={fincasCols} searchPlaceholder="Buscar finca o ruta..." exportFileName="fincas_coordenadas" />
        )}
        {tabActiva === 'companias' && (
          <DataTable data={companiasLista} columns={companiasCols} searchPlaceholder="Buscar compañía o receptoría principal..." exportFileName="companias_coordenadas" />
        )}
        {tabActiva === 'cruces' && (
          <DataTable data={analisis?.cruces ?? []} columns={crucesCols} searchPlaceholder="Buscar cruce de rutas..." exportFileName="cruces_rutas" />
        )}
        {tabActiva === 'simulador' && (
          <div className="space-y-4">
            <div className="bg-purple-50/70 border border-purple-200 rounded-xl p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-purple-950">Estudio y Trazo de Ruta Multi-Punto (cualquier día o finca)</h3>
                  <p className="text-xs text-purple-700">
                    Agrega 2 o más fincas o puntos GPS de distintos días/tickets, ordénalos y traza la ruta real por carretera con OSRM.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={puntosSimulador.length < 2 || calculandoOsrm}
                    onClick={() => trazarPuntosOSRM(puntosSimulador)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-600 text-white text-xs font-bold hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    {calculandoOsrm ? 'Calculando...' : 'Trazar Ruta Multi-Punto'}
                  </button>
                  {puntosSimulador.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPuntosSimulador([]);
                        setRutaOsrmInfo(null);
                        if (osrmLayerRef.current && mapRef.current) {
                          mapRef.current.removeLayer(osrmLayerRef.current);
                          osrmLayerRef.current = null;
                        }
                      }}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Limpiar
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-2 items-end">
                <div>
                  <label className="block text-[11px] font-bold text-purple-900 uppercase mb-1">
                    Agregar Finca o Punto GPS de Viaje
                  </label>
                  <SearchableSelect
                    options={simuladorSelectOptions}
                    value={puntoSimuladorSel}
                    onChange={(v) => {
                      if (v) agregarPuntoSimulador(v);
                    }}
                    placeholder="Buscar finca, ticket, chofer o fecha..."
                  />
                </div>
                <div className="text-xs text-purple-700 font-semibold pb-2 inline-flex items-center gap-1">
                  <Plus className="w-3.5 h-3.5" /> Selecciona para añadir al recorrido
                </div>
              </div>
            </div>

            {puntosSimulador.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                Aún no hay puntos agregados. Selecciona 2 o más fincas o puntos GPS arriba para estudiar la ruta.
              </div>
            ) : (
              <div className="space-y-2">
                {puntosSimulador.map((p, idx) => (
                  <div
                    key={p.uid}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded-full bg-purple-600 text-white text-xs font-extrabold flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{p.nombre}</div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {p.detalle} • {p.latitud.toFixed(5)}, {p.longitud.toFixed(5)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moverPuntoSimulador(idx, -1)}
                        className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                        title="Subir orden"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === puntosSimulador.length - 1}
                        onClick={() => moverPuntoSimulador(idx, 1)}
                        className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                        title="Bajar orden"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPuntosSimulador((prev) => prev.filter((x) => x.uid !== p.uid))}
                        className="p-1.5 rounded-lg bg-white border border-red-200 text-red-600 hover:bg-red-50"
                        title="Quitar punto"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      </div>

      {/* Modal rápido para fijar coordenadas de finca */}
      {fincaEditando && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-slate-900">Coordenadas GPS — {fincaEditando.nombre}</h3>
              <button type="button" onClick={() => setFincaEditando(null)} className="p-1 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            <LeafletMapPicker
              latitud={editLat}
              longitud={editLng}
              onChange={(lat, lng) => {
                setEditLat(lat);
                setEditLng(lng);
              }}
              height="320px"
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Latitud</label>
                <input
                  type="number"
                  step="0.000001"
                  value={editLat ?? ''}
                  onChange={(e) => setEditLat(e.target.value ? Number(e.target.value) : null)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Longitud</label>
                <input
                  type="number"
                  step="0.000001"
                  value={editLng ?? ''}
                  onChange={(e) => setEditLng(e.target.value ? Number(e.target.value) : null)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFincaEditando(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={editLat == null || editLng == null || guardarCoordsMutation.isPending}
                onClick={() => {
                  if (editLat != null && editLng != null) {
                    guardarCoordsMutation.mutate({ id: fincaEditando.id, lat: editLat, lng: editLng });
                  }
                }}
                className="px-4 py-2 rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 disabled:opacity-50"
              >
                {guardarCoordsMutation.isPending ? 'Guardando...' : 'Guardar Coordenadas'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal rápido para fijar coordenadas de compañía / receptoría */}
      {companiaEditando && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-slate-900">
                Coordenadas GPS — {companiaEditando.esPrincipal ? '🏭 Receptoría Principal: ' : '🏢 '}
                {companiaEditando.nombre}
              </h3>
              <button type="button" onClick={() => setCompaniaEditando(null)} className="p-1 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            <LeafletMapPicker
              latitud={editLat}
              longitud={editLng}
              onChange={(lat, lng) => {
                setEditLat(lat);
                setEditLng(lng);
              }}
              height="320px"
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Latitud</label>
                <input
                  type="number"
                  step="0.000001"
                  value={editLat ?? ''}
                  onChange={(e) => setEditLat(e.target.value !== '' ? Number(e.target.value) : null)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Longitud</label>
                <input
                  type="number"
                  step="0.000001"
                  value={editLng ?? ''}
                  onChange={(e) => setEditLng(e.target.value !== '' ? Number(e.target.value) : null)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCompaniaEditando(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={editLat == null || editLng == null || guardarCoordsCompaniaMutation.isPending}
                onClick={() => {
                  if (editLat != null && editLng != null) {
                    guardarCoordsCompaniaMutation.mutate({ compania: companiaEditando, lat: editLat, lng: editLng });
                  }
                }}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 disabled:opacity-50"
              >
                {guardarCoordsCompaniaMutation.isPending ? 'Guardando...' : 'Guardar Coordenadas'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
