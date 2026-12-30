import { formatFechaLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import apiClient from '@/api/client';
import { operacionesApi } from '@/api/operaciones.api';
import { catalogosApi } from '@/api/catalogos.api';
import { sistemaApi } from '@/api/sistema.api';
import { finanzasApi } from '@/api/finanzas.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { CamionSelect, ChoferSelect, FincaSelect, CompaniaSelect } from '@/components/selectors';
import { SearchableSelect, type SelectOption } from '@/components/common/SearchableSelect';
import Swal from 'sweetalert2';
import { confirmDialog } from '@/lib/sweetalert';
import * as XLSX from 'xlsx';
import { useAuthStore } from '@/stores/authStore';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import type { ControlRutaDto, FincaDto, CamionDto, CompaniaDto, DespachoCompaniaDto, PlanificacionRutaChoferDto } from '@/types';
import { PlanificacionRutasChoferesPage } from './PlanificacionRutasChoferesPage';
import { getTimestampParada, formatFechaHoraParada } from '@/utils/timelapseUtils';
import { esReceptoriaPrincipal, getEstadoTipoLecheEnTicket, getPermisosTipoLecheFinca } from '@/utils/procesoViaje';
import { buscarDuplicadoDiarioFincaLitros, normalizarTipoLeche } from '@/utils/recoleccionRules';
import {
  EvidenciasFincaSection,
  EvidenciasGaleriaModal,
  parseFotosEvidencia,
  toggleEtiquetaEnObservacion,
  type FotoEvidenciaItem,
} from '@/components/common/EvidenciasFincaSection';

interface RutaDetalleFinca {
  id: number;
  fecha: string;
  fincaId: number;
  fincaNombre?: string;
  propietarioNombre?: string;
  propietario?: string;
  litros: number;
  tipoLeche: string;
  esAcida?: boolean;
  horaRecoleccion?: string;
  controlRutaId?: number;
  ticketCodigo?: string;
  conductorNombre?: string;
  conductorId?: number;
  observacion?: string;
  createdAt?: string;
  CreatedAt?: string;
  esDiferido?: boolean;
  litrosOriginales?: number;
  fotoComprobante?: string;
  FotoComprobante?: string;
  foto?: string;
  puedeModificar?: boolean;
  cicloId?: number;
  cicloLiquidacionId?: number;
}

export const RecoleccionRutasPage: React.FC = () => {
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const hasBufala = useAuthStore((state) => state.hasTenantModule('MOD_LECHE_BUFALA'));
  const hasPlanificacion = useAuthStore((state) => state.hasActionPermission('RUTAS_PLANIFICACION', 'VER'));
  const { canCreate: canCreateRutas, canEdit: canEditRutas, canDelete: canDeleteRutas } = useModulePermissions('RUTAS');
  const isAdminStore = useAuthStore((state) => state.isAdmin());
  const isSuperAdmin = useAuthStore((state) => state.isSuperAdmin());
  const rol = user?.rol?.toUpperCase() || '';
  const esAdminOSup = isAdminStore || canEditRutas || canDeleteRutas || hasPlanificacion;
  const esChofer = !esAdminOSup && (rol === 'CHOFER' || rol === 'CONDUCTOR');

  // Fecha local real (evita saltos al día siguiente por UTC en horario nocturno)
  const hoyStr = (() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  })();

  // 3 Vistas Principales (Unificación Planificación + Recolección):
  // 1) 'planificacion': Planificación Diaria de Flota (Promedio 15 Días, asignación y generación de tickets)
  // 2) 'viajes': Control de Rutas & Camiones en Ruta / Tickets
  // 3) 'fincas': Detalle por Fincas (Historial / Buscador)
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const canAccessReceptoria = useAuthStore(
    (s) => s.canAccessTab('receptoria') && s.hasTenantModule('MOD_RECEPTORIA')
  );
  const [menuMasivoAbierto, setMenuMasivoAbierto] = useState(false);
  const [mostrarFinalizados, setMostrarFinalizados] = useState(false);

  const [modoVista, setModoVista] = useState<'planificacion' | 'viajes' | 'fincas'>('viajes');
  const [fechaFiltro, setFechaFiltro] = useState<string>(() => {
    const qFecha = new URLSearchParams(window.location.search).get('fecha');
    return qFecha || hoyStr;
  });

  // Sub-filtros en la vista de Rutas & Camiones
  const [filtroOrigenTicket, setFiltroOrigenTicket] = useState<'todos' | 'RUTA' | 'RECEPTORIA' | 'SALIDAS'>('todos');
  const [filtroEstadoTicket, setFiltroEstadoTicket] = useState<'activos' | 'todos'>('todos');
  const [busquedaTexto, setBusquedaTexto] = useState<string>(() => {
    return new URLSearchParams(window.location.search).get('ticket') || '';
  });

  // Escuchar cambios reactivos en searchParams (por ejemplo si el usuario hace clic en una notificación)
  useEffect(() => {
    const pFecha = searchParams.get('fecha');
    const pTicket = searchParams.get('ticket');

    if (pFecha) {
      setFechaFiltro(pFecha);
    }
    if (pTicket) {
      setBusquedaTexto(pTicket);
      setModoVista('viajes');
      setFiltroEstadoTicket('todos');
      setMostrarFinalizados(true);
    }
  }, [searchParams]);

  // Filtros desplegables para Vista 2: Detalle por Fincas (Historial / Buscador)
  const [filtroDetalleChoferId, setFiltroDetalleChoferId] = useState<number | null>(null);
  const [filtroDetalleFincaId, setFiltroDetalleFincaId] = useState<number | null>(null);

  // Control de acordeón de paradas / fincas en tarjetas de viajes
  const [fincasExpandidas, setFincasExpandidas] = useState<Record<number, boolean>>({});

  // Ticket seleccionado actualmente
  const [viajeActivo, setViajeActivo] = useState<ControlRutaDto | null>(null);

  // Cache reactivo de fincas/paradas por ticket para garantizar sincronización 100% en vivo
  const [fincasTicketsMap, setFincasTicketsMap] = useState<Record<number, any[]>>({});
  const [loadingFincasMap, setLoadingFincasMap] = useState<Record<number, boolean>>({});

  const cargarFincasTicket = async (ticketId: number, silencioso = false) => {
    if (!ticketId) return [];
    try {
      if (!silencioso) setLoadingFincasMap((prev) => ({ ...prev, [ticketId]: true }));
      const paradas = await operacionesApi.getFincasViaje(ticketId);
      setFincasTicketsMap((prev) => ({ ...prev, [ticketId]: paradas || [] }));
      return paradas || [];
    } catch (err) {
      console.error(`Error cargando paradas para ticket #${ticketId}:`, err);
      return [];
    } finally {
      if (!silencioso) setLoadingFincasMap((prev) => ({ ...prev, [ticketId]: false }));
    }
  };

  // Modal Timelapse & Recorrido en Ruta
  const [modalTimelapse, setModalTimelapse] = useState(false);
  const [viajeTimelapse, setViajeTimelapse] = useState<ControlRutaDto | null>(null);

  // Estado para rastrear momento de detección de paradas móviles y reloj en vivo
  const [paradasDetectadasEnSesion, setParadasDetectadasEnSesion] = useState<Record<number, number>>({});
  const [nowTick, setNowTick] = useState(Date.now());
  const [ticketsTitilando, setTicketsTitilando] = useState<Record<number, number>>({});
  const prevTicketsDataRef = useRef<Record<number, { count: number; litros: number }>>({});
  const paradasVistasRef = useRef<Set<number>>(new Set());
  const esPrimeraCargaParadasRef = useRef<boolean>(true);

  // Reloj permanente cada segundo para animaciones y cuenta regresiva de titilar en toda la vista
  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Helper para verificar si proviene de la App Móvil (estricto)
  const esOrigenMovil = (item: any): boolean => {
    if (!item) return false;
    const obs = String(item.observacion || item.Observacion || '').toUpperCase();
    return obs.includes('[ORIGEN_MOVIL]') || obs.includes('APP MÓVIL') || obs.includes('APP MOVIL');
  };

  // Helper para verificar si una parada debe estar titilando (20 segundos, estrictamente menos de un minuto)
  const estaTitilando = (p: any): boolean => {
    if (!esOrigenMovil(p)) return false; // NUNCA titila si fue registrada desde la web
    const refTime = paradasDetectadasEnSesion[p.id];
    if (!refTime || refTime <= 0) return false;
    const diff = nowTick - refTime;
    return diff >= 0 && diff < 20000;
  };

  // Polling ultra-reactivo en vivo cada 2.5s cuando el modal Timelapse está abierto (sin recargar la página)
  useEffect(() => {
    if (!modalTimelapse || !viajeTimelapse?.id) return;
    const est = String(viajeTimelapse.estado || '').trim().toUpperCase();
    if (est === 'FINALIZADO' || est === 'CERRADO' || (viajeTimelapse.procesoActualId || 1) >= 4) return;

    // Reloj cada segundo para animaciones y cuenta regresiva del titilar
    const timerTick = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);

    // Sondeo de servidor cada 2.5 segundos sin recargar página
    const timerPoll = setInterval(async () => {
      try {
        await cargarFincasTicket(viajeTimelapse.id, true);
        refetchViajes();
      } catch (err) {
        console.error('Error sondeo en vivo timelapse:', err);
      }
    }, 2500);

    return () => {
      clearInterval(timerTick);
      clearInterval(timerPoll);
    };
  }, [modalTimelapse, viajeTimelapse?.id]);

  // Rastrear nuevas paradas que ingresan y calcular si les corresponde titilar (25 seg)
  useEffect(() => {
    if (!modalTimelapse || !viajeTimelapse?.id) return;
    const paradas = fincasTicketsMap[viajeTimelapse.id] || [];
    if (paradas.length === 0) return;

    const ahora = Date.now();
    let huboNuevos = false;
    const nuevoMap = { ...paradasDetectadasEnSesion };

    for (const p of paradas) {
      if (!p.id) continue;
      if (nuevoMap[p.id] === undefined) {
        if (esOrigenMovil(p)) {
          const serverCreated = p.createdAt || (p as any).CreatedAt;
          const createdAtMs = serverCreated ? new Date(serverCreated).getTime() : ahora;
          const antiguedadMs = Math.abs(ahora - createdAtMs);

          // Si fue creado en los últimos 20 segundos
          if (antiguedadMs < 20000) {
            nuevoMap[p.id] = ahora;
            huboNuevos = true;
          } else {
            // Ya tiene más de 20 segundos de antigüedad; no debe titilar
            nuevoMap[p.id] = 0;
            huboNuevos = true;
          }
        } else {
          // Parada registrada desde la web o sin marca móvil; nunca titila
          nuevoMap[p.id] = 0;
          huboNuevos = true;
        }
      }
    }

    if (huboNuevos) {
      setParadasDetectadasEnSesion(nuevoMap);
    }
  }, [modalTimelapse, viajeTimelapse?.id, fincasTicketsMap]);

  // Modales Operativos
  const [modalIniciarViaje, setModalIniciarViaje] = useState(false);
  const [modalRegistroFinca, setModalRegistroFinca] = useState(false);
  const [modalAsignarRutas, setModalAsignarRutas] = useState(false);
  const [ticketParaRutas, setTicketParaRutas] = useState<any | null>(null);
  const [rutasSeleccionadasTicket, setRutasSeleccionadasTicket] = useState<number[]>([]);
  const [modalEditarRecoleccion, setModalEditarRecoleccion] = useState(false);
  const [modalEnviarReceptoria, setModalEnviarReceptoria] = useState(false);
  const [modalEnviarCompania, setModalEnviarCompania] = useState(false);
  const [modalTraspaso, setModalTraspaso] = useState(false);
  const [modalCerrarViaje, setModalCerrarViaje] = useState(false);

  // Formulario Iniciar Viaje (con Selección Múltiple de Rutas, Personalización de Fincas y Validación de Capacidad)
  const [formIniciar, setFormIniciar] = useState({
    fecha: fechaFiltro || hoyStr,
    camionId: 0,
    choferId: user?.id && rol === 'CHOFER' ? user.id : 0,
    rutaLogisticaId: 0,
    rutasLogisticasIds: [] as number[],
    toleranciaPorcentaje: 15,
    odometroInicialKm: '' as any,
    observaciones: '',
  });

  // Fincas seleccionadas específicamente para el viaje a iniciar (permite modificar la logística antes de arrancar)
  const [fincasSeleccionadasIniciar, setFincasSeleccionadasIniciar] = useState<number[]>([]);
  const [busquedaFincaIniciar, setBusquedaFincaIniciar] = useState('');
  const [busquedaRutaIniciar, setBusquedaRutaIniciar] = useState('');
  const [mostrarTodasLasFincasIniciar, setMostrarTodasLasFincasIniciar] = useState(false);

  const abrirModalIniciarViaje = () => {
    setFormIniciar((prev) => ({
      ...prev,
      fecha: fechaFiltro || hoyStr,
      choferId: user?.id && rol === 'CHOFER' ? user.id : prev.choferId,
    }));
    setFincasSeleccionadasIniciar([]);
    setBusquedaFincaIniciar('');
    setBusquedaRutaIniciar('');
    setMostrarTodasLasFincasIniciar(false);
    setModalIniciarViaje(true);
  };

  // Formulario Modal Registrar Recolección en Finca (para tickets abiertos)
  const [formFinca, setFormFinca] = useState({
    fincaId: 0,
    litros: '' as any,
    tipoLeche: 'VACA',
    esAcida: false,
    esDiferido: false,
    litrosDiferir: '' as any,
    fechaDiferido: '',
    cicloDestinoId: 0,
    fecha: '',
    observacion: '',
    fotoComprobante: '',
    fotosEvidencia: [] as FotoEvidenciaItem[],
  });
  const [fotoReciboModal, setFotoReciboModal] = useState<string | null>(null);
  const [salidaValidarModal, setSalidaValidarModal] = useState<{
    item: any;
    litros: string;
    obs: string;
    foto: string;
  } | null>(null);
  const [validandoSalida, setValidandoSalida] = useState(false);
  const [evidenciasModal, setEvidenciasModal] = useState<{
    fincaNombre: string;
    propietarioNombre?: string;
    telefono?: string;
    fecha?: string;
    litros?: number;
    observacion?: string;
    fotos: FotoEvidenciaItem[];
  } | null>(null);
  const fileInputComprobanteRef = useRef<HTMLInputElement | null>(null);

  // Filtro unificado de paradas por ticket (Finca o Propietario)
  const [filtroParadasTicket, setFiltroParadasTicket] = useState<Record<number, string>>({});
  // Filtro unificado en modal Timelapse (Finca o Propietario)
  const [busquedaTimelapse, setBusquedaTimelapse] = useState('');

  // Formulario Editar Recolección
  const [formEditar, setFormEditar] = useState({
    id: 0,
    fincaId: 0,
    fincaNombre: '',
    propietarioNombre: '',
    litros: 0,
    tipoLeche: 'VACA',
    esAcida: false,
    esDiferido: false,
    litrosDiferir: '' as any,
    fechaDiferido: '',
    cicloDestinoId: 0,
    fecha: '',
    observacion: '',
    fotoComprobante: '',
    fotosEvidencia: [] as FotoEvidenciaItem[],
  });

  // Formulario Enviar Receptoría (1:1 V2_3_11_26)
  const [formReceptoria, setFormReceptoria] = useState({
    observacion: '',
  });

  // Formulario Enviar Compañía Directo (Multi-Destino 1:1 V2_3_11_26 modalEntregaDirecta)
  interface FilaEntregaDirecta {
    companiaId: number;
    litros: number | string;
    tipoLeche: string;
    origenServicio?: 'RUTA' | 'TRANSPORTE' | 'ACIDA';
    origenFincasCount?: number;
  }
  const [filasEntregaDirecta, setFilasEntregaDirecta] = useState<FilaEntregaDirecta[]>([
    { companiaId: 0, litros: '', tipoLeche: 'VACA' },
  ]);
  const [obsEntregaDirecta, setObsEntregaDirecta] = useState('');

  // Formulario Traspaso (1:1 V2_3_11_26 modalTraspasoLeche)
  const [modoTraspaso, setModoTraspaso] = useState<'EXISTENTE' | 'NUEVO'>('EXISTENTE');
  const [formTraspaso, setFormTraspaso] = useState({
    ticketDestinoId: 0,
    choferDestinoId: 0,
    litrosTraspaso: 0 as number | string,
    observacion: '',
  });
  const [traspasoChoferDestinoId, setTraspasoChoferDestinoId] = useState<number>(0);
  const [traspasoFechaDestino, setTraspasoFechaDestino] = useState<string>(hoyStr);

  // Formulario Cerrar Viaje
  const [formCerrar, setFormCerrar] = useState({
    odometroFinalKm: '' as any,
    observaciones: '',
  });

  // =========================================================================
  // REACT QUERIES
  // =========================================================================
  const { data: viajes = [], refetch: refetchViajes } = useQuery<ControlRutaDto[]>({
    queryKey: ['rutas-viajes-hoy', fechaFiltro],
    queryFn: () => operacionesApi.getControles(fechaFiltro),
    refetchInterval: 3500,
  });

  // Planificaciones de Rutas-choferes sincronizadas
  const { data: planificaciones = [], refetch: refetchPlanificaciones } = useQuery<PlanificacionRutaChoferDto[]>({
    queryKey: ['planificaciones-choferes', fechaFiltro],
    queryFn: () => operacionesApi.getPlanificacionesChoferes(fechaFiltro),
    refetchInterval: 5000,
  });

  // Modal Modificar Fincas de la Ruta en Caliente (Regla de Blindaje)
  const [modalModificarFincasTicket, setModalModificarFincasTicket] = useState(false);
  const [ticketParaModificarFincas, setTicketParaModificarFincas] = useState<ControlRutaDto | null>(null);
  const [fincasSeleccionadasTicket, setFincasSeleccionadasTicket] = useState<number[]>([]);
  const [fincasBloqueadasTicket, setFincasBloqueadasTicket] = useState<number[]>([]);
  const [busquedaFincaModalTicket, setBusquedaFincaModalTicket] = useState('');

  const abrirModalModificarFincasTicket = (ticket: ControlRutaDto) => {
    setTicketParaModificarFincas(ticket);
    const paradas = fincasTicketsMap[ticket.id] || [];
    // Fincas que ya tienen leche recolectada (> 0 L) quedan blindadas
    const bloqueadas = paradas
      .filter((p: any) => Number(p.litros || p.Litros || 0) > 0)
      .map((p: any) => Number(p.fincaId || p.FincaId));
    const todasEnTicket = paradas.map((p: any) => Number(p.fincaId || p.FincaId));
    setFincasBloqueadasTicket(bloqueadas);
    setFincasSeleccionadasTicket(Array.from(new Set(todasEnTicket)));
    setBusquedaFincaModalTicket('');
    setModalModificarFincasTicket(true);
  };

  const modificarFincasTicketMutation = useMutation({
    mutationFn: ({ ticketId, fincaIds }: { ticketId: number; fincaIds: number[] }) =>
      operacionesApi.modificarFincasTicket(ticketId, fincaIds),
    onSuccess: (res) => {
      toast.success(res.message || 'Fincas de la ruta actualizadas exitosamente');
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['planificaciones-choferes'] });
      if (ticketParaModificarFincas?.id) {
        cargarFincasTicket(ticketParaModificarFincas.id);
      }
      setModalModificarFincasTicket(false);
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || 'Error al modificar las fincas de la ruta');
    },
  });

  // Precargar y actualizar paradas reales para todos los viajes visibles (detecta nuevas fincas al instante)
  useEffect(() => {
    if (viajes && viajes.length > 0) {
      viajes.forEach((v) => {
        if (v.id) {
          cargarFincasTicket(v.id, true);
        }
      });
    }
  }, [viajes]);

  // Rastrear actividad reciente en tickets para hacerlos TITILAR (durante 20 segundos, estrictamente menos de un minuto)
  useEffect(() => {
    if (!viajes || viajes.length === 0) return;
    const ahora = Date.now();

    // 1. En la primera carga de la página, registrar todas las paradas existentes para que NO titilen por defecto
    if (esPrimeraCargaParadasRef.current) {
      let algunaCargada = false;
      viajes.forEach((v) => {
        const paradas = fincasTicketsMap[v.id] || [];
        if (paradas.length > 0) algunaCargada = true;
        paradas.forEach((p: any) => {
          if (p.id) paradasVistasRef.current.add(p.id);
        });
        prevTicketsDataRef.current[v.id] = {
          count: paradas.length,
          litros: v.totalLitrosFinca || paradas.reduce((acc: number, p: any) => acc + Number(p.litros || p.Litros || 0), 0),
        };
      });
      if (algunaCargada) {
        esPrimeraCargaParadasRef.current = false;
      }
      return;
    }

    // 2. En encuestas posteriores (en vivo): detectar ÚNICAMENTE paradas nuevas agregadas en tiempo real
    let huboCambios = false;
    const nuevosTitilando = { ...ticketsTitilando };

    viajes.forEach((v) => {
      const est = (v.estado || '').toUpperCase();
      const estP = (v.estadoProceso || '').toUpperCase();
      const esFin =
        est === 'FINALIZADO' ||
        est === 'CERRADO' ||
        est === 'CUADRADO' ||
        est === 'ENTREGADO' ||
        est === 'AUDITADO' ||
        estP === 'FINALIZADO' ||
        estP === 'CERRADO' ||
        v.procesoActualId === 3 ||
        v.procesoActualId === 4;

      const fechaTicketStr = (v.fecha || '').split('T')[0];
      const esDeHoy = Boolean(fechaTicketStr && fechaTicketStr === hoyStr);

      // Tickets finalizados o de fechas anteriores NUNCA titilan
      if (esFin || !esDeHoy) {
        if (nuevosTitilando[v.id]) {
          delete nuevosTitilando[v.id];
          huboCambios = true;
        }
        return;
      }

      const paradas = fincasTicketsMap[v.id] || [];
      const litrosActuales = v.totalLitrosFinca || paradas.reduce((acc: number, p: any) => acc + Number(p.litros || p.Litros || 0), 0);
      const paradasCount = paradas.length;

      // Buscar si hay alguna parada nueva que haya sido agregada en los últimos 45 segundos reales
      let tieneParadaNuevaEnVivo = false;
      paradas.forEach((p: any) => {
        const timeStamp = p.createdAt || (p as any).CreatedAt;
        const fechaParadaMs = timeStamp ? new Date(timeStamp).getTime() : 0;
        const esCreadaReciente = fechaParadaMs > 0 && (ahora - fechaParadaMs) < 45000;

        if (p.id && !paradasVistasRef.current.has(p.id)) {
          paradasVistasRef.current.add(p.id);
          if (esCreadaReciente) {
            tieneParadaNuevaEnVivo = true;
          }
        }
      });

      if (tieneParadaNuevaEnVivo) {
        // Titila durante 20 segundos estrictos (menos de un minuto)
        nuevosTitilando[v.id] = ahora + 20000;
        huboCambios = true;
      }

      prevTicketsDataRef.current[v.id] = { count: paradasCount, litros: litrosActuales };
    });

    if (huboCambios) {
      setTicketsTitilando(nuevosTitilando);
    }
  }, [viajes, fincasTicketsMap]);

  const { data: despachos = [], refetch: refetchDespachos } = useQuery<DespachoCompaniaDto[]>({
    queryKey: ['rutas-despachos-hoy', fechaFiltro],
    queryFn: () => operacionesApi.getDespachosCompanias(fechaFiltro),
    refetchInterval: 8000,
  });

  const { data: recolecciones = [], isLoading: loadingRecolecciones, refetch: refetchRecolecciones } = useQuery<RutaDetalleFinca[]>({
    queryKey: ['rutas-fincas-hoy', fechaFiltro],
    queryFn: async () => {
      const res = await apiClient.get<RutaDetalleFinca[]>(`/rutas/hoy?fecha=${fechaFiltro}`).catch(() => ({ data: [] }));
      return Array.isArray(res.data) ? res.data : [];
    },
    refetchInterval: 8000,
  });

  const cambiarModoVista = (modo: 'planificacion' | 'viajes' | 'fincas') => {
    setModoVista(modo);
    refetchViajes();
    refetchPlanificaciones();
    refetchRecolecciones();
    refetchDespachos();
  };

  const { data: camiones = [] } = useQuery<CamionDto[]>({
    queryKey: ['camiones'],
    queryFn: () => catalogosApi.getCamiones(true),
  });

  const { data: fincas = [] } = useQuery<FincaDto[]>({
    queryKey: ['fincas'],
    queryFn: () => catalogosApi.getFincas(true),
  });

  const { data: companias = [] } = useQuery<CompaniaDto[]>({
    queryKey: ['companias'],
    queryFn: () => catalogosApi.getCompanias(true),
  });

  const { data: conductores = [] } = useQuery<any[]>({
    queryKey: ['conductores'],
    queryFn: () => catalogosApi.getChoferes(),
  });

  const { data: rutasLogistica = [] } = useQuery<any[]>({
    queryKey: ['rutas-logistica'],
    queryFn: () => operacionesApi.getRutasLogistica(),
  });

  const { data: ciclos = [] } = useQuery<any[]>({
    queryKey: ['ciclos-semanales'],
    queryFn: () => finanzasApi.getCiclos(),
  });

  const { data: cicloActivo = null } = useQuery<any>({
    queryKey: ['ciclo-activo'],
    queryFn: () => finanzasApi.getCicloActivo(),
  });

  // Semana operativa de la fecha seleccionada
  const cicloFechaFiltro = useMemo(() => {
    if (!Array.isArray(ciclos) || ciclos.length === 0 || !fechaFiltro) return null;
    return ciclos.find((c: any) => {
      const fIni = String(c.fechaInicio).split('T')[0];
      const fFin = String(c.fechaFin).split('T')[0];
      return fechaFiltro >= fIni && fechaFiltro <= fFin;
    }) || null;
  }, [ciclos, fechaFiltro]);

  const esSemanaOperativa = useMemo(() => {
    if (!cicloFechaFiltro) return true;
    return String(cicloFechaFiltro.estado || '').toUpperCase() === 'ABIERTO';
  }, [cicloFechaFiltro]);

  // Consulta histórica de fincas para cálculo del promedio semanal en vivo
  const fecha90DiasAtrasStr = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 90);
    return formatFechaLocalYMD(d);
  }, []);

  const { data: reporteFincasPromedios = [] } = useQuery({
    queryKey: ['reporte-fincas-promedios-rutas', fecha90DiasAtrasStr, hoyStr],
    queryFn: () => sistemaApi.getReporteFincas(fecha90DiasAtrasStr, hoyStr),
    staleTime: 1000 * 60 * 15,
  });

  const mapaPromediosFincas = useMemo(() => {
    const map = new Map<number, number>();
    reporteFincasPromedios.forEach((rf: any) => {
      const detalle = Array.isArray(rf.detalle) && rf.detalle.length > 0 ? rf.detalle.slice(-15) : [];
      const cant = detalle.length > 0 ? detalle.length : 1;
      const total = detalle.length > 0
        ? detalle.reduce((acc: number, item: any) => acc + Number(item.litros || 0), 0)
        : Number(rf.totalLitros || 0);
      const prom = total > 0 ? Math.round(total / cant) : 0;
      if (prom > 0) map.set(Number(rf.id), prom);
    });
    return map;
  }, [reporteFincasPromedios]);

  const getPromedioFinca = (fincaId: number, f?: any): number => {
    if (mapaPromediosFincas.has(fincaId)) return mapaPromediosFincas.get(fincaId)!;
    return Number(f?.promedioLitrosDiarios || f?.litrosPromedio || 0) || 190;
  };

  // =========================================================================
  // MUTATIONS
  // =========================================================================
  const iniciarMutation = useMutation({
    mutationFn: async (dto: typeof formIniciar) => {
      const payload: any = {
        fecha: dto.fecha,
        camionId: dto.camionId,
        choferId: dto.choferId,
        rutaLogisticaId: dto.rutasLogisticasIds.length > 0 ? dto.rutasLogisticasIds[0] : (dto.rutaLogisticaId || undefined),
        rutasLogisticasIds: dto.rutasLogisticasIds,
        fincaIds: fincasSeleccionadasIniciar.length > 0 ? fincasSeleccionadasIniciar : undefined,
        odometroInicialKm: dto.odometroInicialKm ? Number(dto.odometroInicialKm) : undefined,
        observacion: dto.observaciones,
      };
      const res = await operacionesApi.iniciarViaje(payload);
      if (res?.id && fincasSeleccionadasIniciar.length > 0) {
        try {
          await operacionesApi.modificarFincasTicket(res.id, fincasSeleccionadasIniciar);
        } catch (e) {
          console.warn('Sincronización complementaria de fincas:', e);
        }
      }
      return res;
    },
    onSuccess: (data, variables) => {
      const fechaCreada = variables?.fecha;
      if (fechaCreada) {
        setFechaFiltro(fechaCreada);
      }
      toast.success(data.message || 'Viaje iniciado exitosamente');
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['planificaciones-choferes'] });
      setModalIniciarViaje(false);
      setFincasSeleccionadasIniciar([]);
      setFormIniciar({
        fecha: fechaCreada || fechaFiltro || hoyStr,
        camionId: 0,
        choferId: user?.id && rol === 'CHOFER' ? user.id : 0,
        rutaLogisticaId: 0,
        rutasLogisticasIds: [],
        toleranciaPorcentaje: 15,
        odometroInicialKm: '',
        observaciones: '',
      });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al iniciar viaje');
    },
  });

  const comprimirImagenRecibo = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const maxWidth = 1200;
          const maxHeight = 1200;
          let width = img.width;
          let height = img.height;
          if (width > height) {
            if (width > maxWidth) {
              height = Math.round((height * maxWidth) / width);
              width = maxWidth;
            }
          } else {
            if (height > maxHeight) {
              width = Math.round((width * maxHeight) / height);
              height = maxHeight;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(e.target?.result as string);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        };
        img.onerror = reject;
        img.src = e.target?.result as string;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  const handleFotoComprobanteChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const base64 = await comprimirImagenRecibo(file);
      setFormFinca((prev) => ({ ...prev, fotoComprobante: base64 }));
      toast.success('Foto del comprobante/recibo adjuntada correctamente');
    } catch (err) {
      toast.error('No se pudo procesar la foto');
    }
    e.target.value = '';
  };

  const getDefaultDiferidoDestino = (fechaBase?: string) => {
    const ciclosList = Array.isArray(ciclos) ? ciclos : [];
    const baseId = Number(cicloFechaFiltro?.id || cicloActivo?.id || 0);
    const sig = ciclosList
      .filter((s: any) => Number(s.id) > baseId)
      .sort((a: any, b: any) => Number(a.id) - Number(b.id))[0];
    const fechaSig = sig?.fechaInicio
      ? String(sig.fechaInicio).split('T')[0]
      : (fechaBase ? String(fechaBase).split('T')[0] : hoyStr);
    return {
      cicloDestinoId: sig ? Number(sig.id) : 0,
      fechaDiferido: fechaSig,
    };
  };

  const resolverCicloPorFechaDiferido = (fechaStr: string, fallbackId?: number) => {
    const ciclosList = Array.isArray(ciclos) ? ciclos : [];
    if (fechaStr) {
      const match = ciclosList.find((s: any) => {
        const ini = s.fechaInicio ? String(s.fechaInicio).split('T')[0] : '';
        const fin = s.fechaFin ? String(s.fechaFin).split('T')[0] : '';
        return ini && fin && fechaStr >= ini && fechaStr <= fin;
      });
      if (match) return Number(match.id);
    }
    return fallbackId && fallbackId > 0 ? fallbackId : undefined;
  };

  const guardarRecoleccionModalMutation = useMutation({
    mutationFn: async (dto: typeof formFinca) => {
      if (!viajeActivo) throw new Error('No hay ticket activo seleccionado');
      const totalLts = Number(dto.litros);
      const ltsDiferir = dto.esDiferido ? Number(dto.litrosDiferir || totalLts) : 0;
      if (dto.esDiferido && (ltsDiferir <= 0 || ltsDiferir > totalLts)) {
        throw new Error(`Los litros a diferir deben ser mayores a 0 y menores o iguales a ${totalLts} L`);
      }
      const fechaTarget = (dto.fecha || (viajeActivo.fecha ? viajeActivo.fecha.split('T')[0] : '') || fechaFiltro || hoyStr).split('T')[0];
      const poolRegistrosDia = [
        ...(Array.isArray(recolecciones) ? recolecciones : []),
        ...Object.values(fincasTicketsMap || {}).flat(),
      ];
      const dupWeb = buscarDuplicadoDiarioFincaLitros(poolRegistrosDia as any[], {
        fincaId: Number(dto.fincaId),
        fecha: fechaTarget,
        litros: totalLts,
        tipoLeche: dto.tipoLeche,
        esAcida: dto.esAcida,
        excluirControlRutaIdMismaFinca: Number(viajeActivo.id),
      });
      if (dupWeb) {
        throw new Error(
          `Duplicado bloqueado: esta finca ya tiene un registro el ${fechaTarget} con exactamente ${totalLts.toLocaleString('es-VE')} L (${dupWeb.tipoDesc}) en ${dupWeb.ticketRef} (${dupWeb.choferNombre}). Puede recolectar la misma finca en otro turno (mañana/tarde), pero nunca con los mismos litros exactos el mismo día.`
        );
      }
      const payload: any = {
        controlRutaId: viajeActivo.id,
        fincaId: dto.fincaId,
        litros: totalLts,
        tipoLeche: dto.tipoLeche,
        esAcida: dto.esAcida,
        esDiferido: false,
        fecha: dto.fecha || (viajeActivo.fecha ? viajeActivo.fecha.split('T')[0] : undefined),
        observacion: dto.observacion,
        fotoComprobante: dto.fotoComprobante || undefined,
        fotosEvidenciaJson: dto.fotosEvidencia && dto.fotosEvidencia.length > 0 ? JSON.stringify(dto.fotosEvidencia) : '',
      };
      const res: any = await operacionesApi.agregarFincaViaje(viajeActivo.id, payload);
      if (dto.esDiferido && ltsDiferir > 0 && res?.rutaId) {
        const cicloDest = resolverCicloPorFechaDiferido(dto.fechaDiferido, dto.cicloDestinoId);
        await operacionesApi.diferirLitros(Number(res.rutaId), {
          litrosDiferir: ltsDiferir,
          cicloDestinoId: cicloDest,
          motivo: dto.observacion || (dto.fechaDiferido ? `Diferido al ${dto.fechaDiferido}` : 'Solicitud del productor'),
          fechaDestino: dto.fechaDiferido || undefined,
        });
      }
      return res;
    },
    onSuccess: async (data) => {
      toast.success(data.message || 'Finca agregada al viaje exitosamente');
      if (viajeActivo?.id) {
        await cargarFincasTicket(viajeActivo.id);
        queryClient.invalidateQueries({ queryKey: ['fincas-ticket', viajeActivo.id] });
      }
      if (viajeTimelapse?.id && viajeTimelapse.id !== viajeActivo?.id) {
        await cargarFincasTicket(viajeTimelapse.id);
        queryClient.invalidateQueries({ queryKey: ['fincas-ticket', viajeTimelapse.id] });
      }
      queryClient.invalidateQueries({ queryKey: ['rutas-fincas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      setModalRegistroFinca(false);
      setFormFinca({ fincaId: 0, litros: '', tipoLeche: 'VACA', esAcida: false, esDiferido: false, litrosDiferir: '', fechaDiferido: '', cicloDestinoId: 0, fecha: '', observacion: '', fotoComprobante: '', fotosEvidencia: [] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || err?.message || 'Error al registrar recolección');
    },
  });

  const abrirModalAsignarRutas = (ticket: any) => {
    setTicketParaRutas(ticket);
    const parsedRutas = (() => {
      const obs = ticket.observacion || '';
      const match = obs.match(/\[RUTAS:([^\]]+)\]/);
      if (match) {
        return match[1].split(',').map((id: string) => Number(id.trim())).filter((x: number) => x > 0);
      }
      return ticket.rutaLogisticaId ? [Number(ticket.rutaLogisticaId)] : [];
    })();
    setRutasSeleccionadasTicket(parsedRutas);
    setModalAsignarRutas(true);
  };

  const asignarRutasMutation = useMutation({
    mutationFn: async ({ ticketId, rutasIds }: { ticketId: number; rutasIds: number[] }) => {
      return operacionesApi.asignarRutasLogisticas(ticketId, {
        rutaLogisticaId: rutasIds.length > 0 ? rutasIds[0] : 0,
        rutasLogisticasIds: rutasIds,
      });
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Rutas logísticas actualizadas en el ticket');
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      setModalAsignarRutas(false);
      setTicketParaRutas(null);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al asignar rutas logísticas al ticket');
    },
  });

  // =========================================================================
  // CARGA MASIVA Y ESCANEO POR FOTO / IA (EXCLUSIVO SUPERADMIN)
  // =========================================================================
  const [modalRutasMasivo, setModalRutasMasivo] = useState(false);
  const [masivoFecha, setMasivoFecha] = useState(hoyStr);
  const [masivoConductorId, setMasivoConductorId] = useState<number>(0);
  const [masivoControlRutaId, setMasivoControlRutaId] = useState<number | null>(null);
  const [masivoFilas, setMasivoFilas] = useState<Array<{
    idTemp: string;
    fincaId: number;
    litros: number | '';
    tipoLeche: string;
    esAcida: boolean;
    observacion: string;
  }>>([]);
  const [isOcrLoading, setIsOcrLoading] = useState(false);
  const [ocrMensaje, setOcrMensaje] = useState<string | null>(null);

  // Estados de Entrega Directa y Recepción para Choferes sin Teléfono (Hoja Física)
  const [masivoRegistrarEntrega, setMasivoRegistrarEntrega] = useState(false);
  const [masivoCompaniaId, setMasivoCompaniaId] = useState<number>(0);
  const [masivoLitrosRecibidos, setMasivoLitrosRecibidos] = useState<number | ''>('');
  const [masivoComprobantePesaje, setMasivoComprobantePesaje] = useState<string>('');
  const [masivoFinalizarInmediato, setMasivoFinalizarInmediato] = useState(false);

  const videoWebcamRef = useRef<HTMLVideoElement | null>(null);
  const canvasWebcamRef = useRef<HTMLCanvasElement | null>(null);
  const streamWebcamRef = useRef<MediaStream | null>(null);
  const fileInputMasivoRef = useRef<HTMLInputElement | null>(null);
  const [camaraActiva, setCamaraActiva] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');

  const abrirModalRutasMasivo = (ticket?: any) => {
    const tkt = ticket || null;
    setMasivoControlRutaId(tkt ? tkt.id : null);
    setMasivoFecha(tkt?.fecha ? tkt.fecha.split('T')[0] : (fechaFiltro || hoyStr));
    setMasivoConductorId(tkt ? (tkt.usuarioId || tkt.conductorId || 0) : 0);
    setOcrMensaje(null);
    setIsOcrLoading(false);
    setCamaraActiva(false);

    // Identificar compañía receptora por defecto
    const compDefault = companias.find((c) => {
      const nom = (c.nombre || '').toUpperCase();
      return nom.includes('RECEPTORIA') || nom.includes('RECEPTORÍA');
    }) || companias[0];
    setMasivoCompaniaId(compDefault ? compDefault.id : 0);
    setMasivoRegistrarEntrega(false);
    setMasivoLitrosRecibidos('');
    setMasivoComprobantePesaje('');
    setMasivoFinalizarInmediato(false);

    setMasivoFilas([
      { idTemp: Math.random().toString(), fincaId: 0, litros: '', tipoLeche: 'VACA', esAcida: false, observacion: '' },
    ]);
    setModalRutasMasivo(true);
  };

  const agregarFilaMasiva = () => {
    setMasivoFilas((prev) => [
      ...prev,
      { idTemp: Math.random().toString(), fincaId: 0, litros: '', tipoLeche: 'VACA', esAcida: false, observacion: '' },
    ]);
  };

  const removerFilaMasiva = (index: number) => {
    setMasivoFilas((prev) => {
      const next = prev.filter((_, idx) => idx !== index);
      return next.length > 0 ? next : [{ idTemp: Math.random().toString(), fincaId: 0, litros: '', tipoLeche: 'VACA', esAcida: false, observacion: '' }];
    });
  };

  const actualizarFilaMasiva = (index: number, campo: string, valor: any) => {
    setMasivoFilas((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [campo]: valor };
      return copy;
    });
  };

  const iniciarCamara = async () => {
    setCamaraActiva(true);
    setOcrMensaje(null);
    try {
      if (streamWebcamRef.current) {
        streamWebcamRef.current.getTracks().forEach((t) => t.stop());
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamWebcamRef.current = stream;
      if (videoWebcamRef.current) {
        videoWebcamRef.current.srcObject = stream;
        await videoWebcamRef.current.play();
      }
    } catch (err: any) {
      toast.error('No se pudo acceder a la cámara: ' + (err.message || 'Verifique permisos'));
      detenerCamara();
    }
  };

  const detenerCamara = () => {
    if (streamWebcamRef.current) {
      streamWebcamRef.current.getTracks().forEach((t) => t.stop());
      streamWebcamRef.current = null;
    }
    if (videoWebcamRef.current) {
      videoWebcamRef.current.srcObject = null;
    }
    setCamaraActiva(false);
  };

  const cambiarCamara = async () => {
    const nextMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    try {
      if (streamWebcamRef.current) {
        streamWebcamRef.current.getTracks().forEach((t) => t.stop());
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextMode, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamWebcamRef.current = stream;
      if (videoWebcamRef.current) {
        videoWebcamRef.current.srcObject = stream;
        await videoWebcamRef.current.play();
      }
    } catch (err: any) {
      toast.error('No se pudo cambiar de cámara');
    }
  };

  const capturarFoto = () => {
    const video = videoWebcamRef.current;
    if (!video || !canvasWebcamRef.current) return;
    const canvas = canvasWebcamRef.current;
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const base64 = canvas.toDataURL('image/jpeg', 0.92);
      detenerCamara();
      procesarImagenOcr(base64);
    }
  };

  const handleSubirArchivoFoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const base64 = evt.target?.result as string;
      if (base64) {
        procesarImagenOcr(base64);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const procesarImagenOcr = async (base64: string) => {
    setIsOcrLoading(true);
    setOcrMensaje(null);
    try {
      const resp = await operacionesApi.procesarOcrImagen(base64);
      const items = resp.items || [];
      if (items.length > 0) {
        const nuevasFilas = items.map((it: any) => {
          let fincaId = it.fincaId || 0;
          const fincaNombreDetectado = it.fincaNombreDetectado || '';
          if (!fincaId && fincaNombreDetectado) {
            const fMatch = fincas.find(
              (f) =>
                f.nombre.toLowerCase().includes(fincaNombreDetectado.toLowerCase()) ||
                fincaNombreDetectado.toLowerCase().includes(f.nombre.toLowerCase())
            );
            if (fMatch) fincaId = fMatch.id;
          }
          const isAcida = Boolean(it.esAcida) || (it.observacion && String(it.observacion).toLowerCase().includes('acid'));
          const tipoLeche = (it.tipoLeche || (fincas.find((f) => f.id === fincaId)?.tipoLeche || 'VACA')).toUpperCase();

          return {
            idTemp: Math.random().toString(),
            fincaId,
            litros: (Number(it.litros) || '') as number | '',
            tipoLeche: tipoLeche.includes('BUFAL') ? 'BUFALA' : 'VACA',
            esAcida: isAcida,
            observacion: it.observacion || '',
          };
        });
        setMasivoFilas(nuevasFilas);
        setOcrMensaje(`Se extrajeron ${items.length} registros con IA. Verifica y edita cualquier dato en la tabla antes de guardar.`);
        toast.success(`Se extrajeron ${items.length} registros de la foto con IA`);
      } else {
        toast.warning('No se detectaron registros legibles en la imagen. Puedes ingresarlos manualmente.');
      }
    } catch (err: any) {
      toast.error('Error al procesar la imagen con IA: ' + (err.response?.data?.message || err.message));
    } finally {
      setIsOcrLoading(false);
    }
  };

  const guardarMasivoMutation = useMutation({
    mutationFn: async () => {
      const filasValidas = masivoFilas.filter((f) => f.fincaId > 0 || (f.litros !== '' && Number(f.litros) > 0));
      if (filasValidas.length === 0) {
        throw new Error('Debes completar al menos una finca con sus litros recolectados.');
      }
      const clavesLote = new Set<string>();
      const poolRegistrosDia = [
        ...(Array.isArray(recolecciones) ? recolecciones : []),
        ...Object.values(fincasTicketsMap || {}).flat(),
      ];
      for (let i = 0; i < filasValidas.length; i++) {
        const f = filasValidas[i];
        if (!f.fincaId || f.fincaId <= 0) {
          throw new Error(`La fila #${i + 1} no tiene una finca válida seleccionada.`);
        }
        if (!f.litros || Number(f.litros) <= 0) {
          throw new Error(`La fila #${i + 1} debe tener una cantidad válida de litros.`);
        }
        const claveFila = `${Number(f.fincaId)}|${Math.round(Number(f.litros) * 100)}|${normalizarTipoLeche(f.tipoLeche)}|${f.esAcida ? 1 : 0}`;
        if (clavesLote.has(claveFila)) {
          throw new Error(`La fila #${i + 1} repite exactamente la misma finca, litros (${f.litros} L), tipo de leche y acidez dentro de esta carga del ${masivoFecha}.`);
        }
        clavesLote.add(claveFila);
        const dupMasivo = buscarDuplicadoDiarioFincaLitros(poolRegistrosDia as any[], {
          fincaId: Number(f.fincaId),
          fecha: masivoFecha,
          litros: Number(f.litros),
          tipoLeche: f.tipoLeche,
          esAcida: f.esAcida,
        });
        if (dupMasivo) {
          throw new Error(
            `Fila #${i + 1} bloqueada: esta finca ya tiene ${Number(f.litros).toLocaleString('es-VE')} L (${dupMasivo.tipoDesc}) el ${masivoFecha} en ${dupMasivo.ticketRef} (${dupMasivo.choferNombre}).`
          );
        }
      }
      const litrosEfectivosRecibidos = masivoLitrosRecibidos !== '' && Number(masivoLitrosRecibidos) > 0
        ? Number(masivoLitrosRecibidos)
        : totalLitrosMasivo;

      const payload = {
        fecha: masivoFecha,
        conductorId: masivoConductorId > 0 ? masivoConductorId : (viajeActivo?.usuarioId || user?.id || 1),
        controlRutaId: masivoControlRutaId || viajeActivo?.id || null,
        items: filasValidas.map((f) => ({
          fincaId: f.fincaId,
          litros: Number(f.litros),
          tipoLeche: f.tipoLeche,
          esAcida: f.esAcida,
          observacion: f.observacion || '',
        })),
        registrarEntrega: masivoRegistrarEntrega,
        companiaDestinoId: masivoRegistrarEntrega ? (masivoCompaniaId || companias.find((c: any) => c.esPrincipal)?.id || companias[0]?.id || null) : null,
        litrosRecibidosPlanta: masivoRegistrarEntrega ? litrosEfectivosRecibidos : null,
        observacionEntrega: masivoComprobantePesaje || '',
        finalizarInmediato: masivoRegistrarEntrega ? masivoFinalizarInmediato : false,
      };
      return operacionesApi.guardarRutasMasivo(payload);
    },
    onSuccess: (data) => {
      Swal.fire({
        icon: 'success',
        title: masivoRegistrarEntrega ? '¡Recolección y Entrega Registrada!' : '¡Recolecciones Registradas!',
        text: data.message || 'Se procesó la carga masiva física exitosamente.',
        confirmButtonColor: '#059669',
        timer: 2800,
        showConfirmButton: false,
      });
      queryClient.invalidateQueries({ queryKey: ['rutas-fincas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-despachos-hoy'] });
      setFechaFiltro(masivoFecha);
      setModoVista('viajes');
      setFiltroEstadoTicket('activos');
      setModalRutasMasivo(false);
      setMasivoFilas([]);
      detenerCamara();
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || err.message || 'Error al guardar recolección masiva');
    },
  });

  const totalLitrosMasivo = useMemo(() => {
    return masivoFilas.reduce((acc, f) => acc + (Number(f.litros) || 0), 0);
  }, [masivoFilas]);

  const limpiarTablaMasiva = () => {
    setMasivoFilas([
      { idTemp: Math.random().toString(), fincaId: 0, litros: '', tipoLeche: 'VACA', esAcida: false, observacion: '' },
      { idTemp: Math.random().toString(), fincaId: 0, litros: '', tipoLeche: 'VACA', esAcida: false, observacion: '' },
      { idTemp: Math.random().toString(), fincaId: 0, litros: '', tipoLeche: 'VACA', esAcida: false, observacion: '' },
    ]);
    setOcrMensaje(null);
  };

  // =========================================================================
  // CARGA MASIVA DE TICKETS DESDE EXCEL (SUPER ADMIN)
  // =========================================================================
  const [modalExcelMasivo, setModalExcelMasivo] = useState(false);
  const [archivoExcelNombre, setArchivoExcelNombre] = useState<string | null>(null);
  const [filasExcel, setFilasExcel] = useState<any[]>([]);
  const [validacionExcel, setValidacionExcel] = useState<any | null>(null);
  const [validandoExcel, setValidandoExcel] = useState(false);
  const [ejecutandoCargaExcel, setEjecutandoCargaExcel] = useState(false);
  const [omitirDuplicadosExcel, setOmitirDuplicadosExcel] = useState(true);
  const [filtroPreviewExcel, setFiltroPreviewExcel] = useState<'TODAS' | 'VALIDAS' | 'DUPLICADAS' | 'ERRORES'>('TODAS');
  const fileInputExcelRef = useRef<HTMLInputElement>(null);

  const parseFechaExcel = (val: any): string => {
    if (!val) return '';
    const str = String(val).trim();

    // 1. Número serial de Excel (número o string numérico: ej. 46323 o "46323")
    const num = Number(str);
    if (!isNaN(num) && num > 30000 && num < 75000) {
      const date = new Date(Math.round((num - 25569) * 86400 * 1000));
      return !isNaN(date.getTime()) ? formatFechaLocalYMD(date) : '';
    }

    // 2. Formato YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

    // 3. Formato DD/MM/YYYY o DD-MM-YYYY o YYYY/MM/DD
    const parts = str.split(/[/.-]/);
    if (parts.length === 3) {
      if (parts[0].length === 4) {
        return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
      }
      return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }

    // 4. Intentar Date estándar
    const parsed = Date.parse(str);
    if (!isNaN(parsed)) {
      const d = new Date(parsed);
      return !isNaN(d.getTime()) ? formatFechaLocalYMD(d) : '';
    }

    return '';
  };

  const parseCondicionesEspecialesExcel = (fincaRaw: string, obsRaw: string = '') => {
    const rawCompleto = `${fincaRaw} ${obsRaw}`.toUpperCase();

    // 1. Detección ÁCIDA
    const esAcida = /ACIDA|ÁCIDA|AGRIA|CORTADA/.test(rawCompleto);
    let precioEspecialUSD: number | undefined = undefined;
    const matchPrecio = fincaRaw.match(/\$?\s*([0-9]+(?:\.[0-9]+)?)/);
    if (matchPrecio && matchPrecio[1]) {
      const p = parseFloat(matchPrecio[1]);
      if (!isNaN(p) && p > 0 && p < 10) {
        precioEspecialUSD = p;
      }
    }

    // 2. Detección Tipo de Leche (BUFALA vs VACA)
    let tipoLeche: 'VACA' | 'BUFALA' = 'VACA';
    if (/🐃|BUFALA|BÚFALA|BUFALO|BÚFALO/.test(rawCompleto)) {
      tipoLeche = 'BUFALA';
    } else if (/🐄|VACA/.test(rawCompleto)) {
      tipoLeche = 'VACA';
    }

    // 3. Limpieza de nombre de finca para matching en catálogo
    // NOTA: Usar límites de palabra (\b) para no mutilar fincas reales como "LA VACANA" -> "La na"
    let nombreLimpio = fincaRaw
      .replace(/[\(].*?[\)]/g, ' ')
      .replace(/🐃|🐄/g, ' ')
      .replace(/\b(BÚFALA|BUFALA|BÚFALO|BUFALO|VACA|VACAS|ÁCIDA|ACIDA|AGRIA|CORTADA)\b/gi, ' ')
      .replace(/\$\s*[0-9]+(?:\.[0-9]+)?/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return { esAcida, precioEspecialUSD, tipoLeche, nombreLimpio };
  };

  const parseDecimalExcel = (val: any) => {
    if (val === undefined || val === null || val === '') return 0;
    if (typeof val === 'number') return Math.round(val);
    let str = String(val).replace(/lts|lt|litros/gi, '').trim();
    // Si tiene separador de miles latino: ej. "1.660" o "6.000"
    if (/^\d{1,3}\.\d{3}$/.test(str)) {
      str = str.replace('.', '');
    } else if (/^\d{1,3},\d{3}$/.test(str)) {
      str = str.replace(',', '');
    } else {
      str = str.replace(',', '.');
    }
    const num = parseFloat(str);
    return isNaN(num) ? 0 : Math.round(num);
  };

  const normalizarTextoComparacion = (texto: string) =>
    (texto || '')
      .toUpperCase()
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const buscarFincaExcel = (valor: string) => {
    if (!valor) return null;
    const rawUpper = valor.toUpperCase().trim();
    const rawNorm = normalizarTextoComparacion(valor);
    if (!rawNorm) return null;

    // 1. Coincidencia exacta directa (TODO A MAYÚSCULAS)
    let found = fincas.find((f) => (f.nombre || '').toUpperCase().trim() === rawUpper);
    if (found) return found;

    // 2. Coincidencia exacta normalizada (sin acentos, mayúsculas uniformes)
    found = fincas.find((f) => normalizarTextoComparacion(f.nombre) === rawNorm);
    if (found) return found;

    // 3. Coincidencia por código o ID numérico
    found = fincas.find(
      (f) =>
        (f.codigo && f.codigo.toUpperCase().trim() === rawUpper) ||
        String(f.id) === rawUpper
    );
    if (found) return found;

    // 4. Si el texto contenía condiciones o emojis (ej: "Tarita🐃 BÚFALA", "San PedroÁCIDA ($0.6500)")
    const { nombreLimpio } = parseCondicionesEspecialesExcel(valor);
    if (nombreLimpio && nombreLimpio.toUpperCase().trim() !== rawUpper) {
      const limpioUpper = nombreLimpio.toUpperCase().trim();
      const limpioNorm = normalizarTextoComparacion(nombreLimpio);

      found = fincas.find((f) => (f.nombre || '').toUpperCase().trim() === limpioUpper);
      if (found) return found;

      found = fincas.find((f) => normalizarTextoComparacion(f.nombre) === limpioNorm);
      if (found) return found;

      // Inclusión parcial con nombre limpio
      found = fincas.find((f) => {
        const fNorm = normalizarTextoComparacion(f.nombre);
        return fNorm.length >= 3 && limpioNorm.length >= 3 && (fNorm.includes(limpioNorm) || limpioNorm.includes(fNorm));
      });
      if (found) return found;
    }

    // 5. Inclusión parcial con nombre original
    found = fincas.find((f) => {
      const fNorm = normalizarTextoComparacion(f.nombre);
      return fNorm.length >= 3 && rawNorm.length >= 3 && (fNorm.includes(rawNorm) || rawNorm.includes(fNorm));
    });

    return found || null;
  };

  const buscarConductorExcel = (valor: string) => {
    if (!valor) return null;
    const rawUpper = valor.toUpperCase().trim();
    const rawNorm = normalizarTextoComparacion(valor);
    if (!rawNorm) return null;

    let found = conductores.find(
      (c) =>
        (c.nombreCompleto || c.nombre || '').toUpperCase().trim() === rawUpper ||
        (c.username || '').toUpperCase().trim() === rawUpper ||
        String(c.id) === rawUpper
    );
    if (found) return found;

    found = conductores.find((c) => {
      const cNorm = normalizarTextoComparacion(c.nombreCompleto || c.nombre || c.username);
      return cNorm === rawNorm || (cNorm.length >= 3 && rawNorm.length >= 3 && (cNorm.includes(rawNorm) || rawNorm.includes(cNorm)));
    });

    return found || null;
  };

  const resolverCamionConductorExcel = (conductorId: number) => {
    if (!conductorId) return camiones[0] || null;
    const asignado = camiones.find((c) => c.usuarioId === conductorId || (c as any).choferHabitualId === conductorId);
    return asignado || camiones[0] || null;
  };

  const procesarArchivoExcel = async (file: File) => {
    setValidandoExcel(true);
    setArchivoExcelNombre(file.name);
    setValidacionExcel(null);
    setFilasExcel([]);

    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const jsonRaw = XLSX.utils.sheet_to_json<Record<string, any>>(worksheet, { defval: '', raw: false });

        if (jsonRaw.length === 0) {
          toast.error('El archivo Excel está vacío.');
          setValidandoExcel(false);
          return;
        }

        const normalizarClave = (str: string) =>
          str
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_|_$/g, '');

        const filasParseadas: any[] = [];
        const filasParaBackend: any[] = [];

        jsonRaw.forEach((rowRaw, idx) => {
          const rowMap: Record<string, any> = {};
          Object.keys(rowRaw).forEach((k) => {
            rowMap[normalizarClave(k)] = rowRaw[k];
          });

          const fechaRaw = rowMap['FECHA'] || rowMap['DATE'] || rowMap['DIA'] || hoyStr;
          const fecha = parseFechaExcel(fechaRaw);

          const fincaRaw = String(rowMap['FINCA'] || rowMap['NOMBRE_FINCA'] || rowMap['PRODUCTOR'] || rowMap['GRANJA'] || '').trim();
          const obsRaw = String(rowMap['OBSERVACION'] || rowMap['OBSERVACIONES'] || rowMap['DETALLE'] || rowMap['NOTA'] || '').trim();
          const acidaRaw = String(rowMap['ACIDA'] || rowMap['ES_ACIDA'] || rowMap['LECHE_ACIDA'] || '').toUpperCase().trim();

          // Detección inteligente de condiciones especiales: Ácida, Búfala/Vaca, Precio y Nombre Limpio
          const condiciones = parseCondicionesEspecialesExcel(fincaRaw, obsRaw);
          const esAcida = condiciones.esAcida || ['SI', 'S', 'YES', 'TRUE', '1', 'VERDADERO'].includes(acidaRaw);
          const tipoLeche = condiciones.tipoLeche;
          const precioLitroUSDAplicado = condiciones.precioEspecialUSD;

          const fincaObj = buscarFincaExcel(fincaRaw);
          const fincaId = fincaObj ? fincaObj.id : 0;
          const fincaNombre = fincaObj ? fincaObj.nombre : (condiciones.nombreLimpio || fincaRaw);

          const litros = parseDecimalExcel(rowMap['LITROS'] || rowMap['LTS'] || rowMap['CANTIDAD'] || rowMap['VOLUMEN'] || 0);

          const conductorRaw = String(rowMap['CONDUCTOR'] || rowMap['CHOFER'] || rowMap['USUARIO'] || rowMap['TRANSPORTISTA'] || '').trim();
          const conductorObj = buscarConductorExcel(conductorRaw);
          const conductorId = conductorObj ? conductorObj.id : 0;
          const conductorNombre = conductorObj ? (conductorObj.nombreCompleto || conductorObj.nombre) : conductorRaw;

          const camionObj = resolverCamionConductorExcel(conductorId);
          const camionPlaca = camionObj ? camionObj.placa : 'S/P';
          const camionCapacidad = camionObj ? (camionObj.capacidadLitros || 10000) : 10000;

          const filaItem = {
            index: idx + 1,
            fecha,
            fechaRaw,
            fincaId,
            fincaNombre,
            fincaRaw,
            conductorId,
            conductorNombre,
            conductorRaw,
            litros,
            esAcida,
            tipoLeche,
            precioLitroUSDAplicado,
            observacion: obsRaw || (precioLitroUSDAplicado ? `[TARIFA: $${precioLitroUSDAplicado}]` : ''),
            camionId: camionObj?.id || null,
            camionPlaca,
            camionCapacidad,
          };

          filasParseadas.push(filaItem);
          filasParaBackend.push({
            index: idx + 1,
            fecha: fecha || null,
            fincaId,
            fincaNombre,
            conductorId,
            conductorNombre,
            litros,
            esAcida,
            tipoLeche,
            precioLitroUSDAplicado,
            observacion: filaItem.observacion,
          });
        });

        // Validar con Backend (duplicados, ciclos, camiones)
        const resVal = await operacionesApi.validarCargaMasivaExcel(filasParaBackend);
        setValidacionExcel(resVal);

        const resMap = new Map((resVal.resultados || []).map((r) => [r.index, r]));
        const filasCompletas = filasParseadas.map((f) => {
          const r = resMap.get(f.index);
          return {
            ...f,
            esValido: r ? r.esValido : (f.fincaId > 0 && f.conductorId > 0 && f.litros > 0 && Boolean(f.fecha)),
            esDuplicado: r ? r.esDuplicado : false,
            mensajeValidacion: r ? r.mensaje : (f.fincaId > 0 && f.conductorId > 0 && f.litros > 0 ? 'Válida' : 'Incompleta'),
            ticketExistenteId: r?.ticketExistenteId,
            ticketCodigo: r?.ticketCodigo,
            ticketEstado: r?.ticketEstado,
            camionPlaca: r?.camionPlaca || f.camionPlaca,
            camionId: r?.camionId || f.camionId,
            camionCapacidadLitros: r?.camionCapacidadLitros || f.camionCapacidad,
          };
        });

        setFilasExcel(filasCompletas);

        if (resVal.filasConError > 0) {
          toast.warning(`Archivo leído con ${resVal.filasConError} error(es) detectados.`);
        } else if (resVal.filasDuplicadas > 0) {
          toast.info(`Se detectaron ${resVal.filasDuplicadas} registros ya existentes en el sistema.`);
        } else {
          toast.success('¡Archivo validado exitosamente! Data 100% consistente.');
        }
      } catch (err: any) {
        console.error('Error al procesar Excel:', err);
        toast.error(err.message || 'Error al procesar archivo Excel');
      } finally {
        setValidandoExcel(false);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const descargarPlantillaExcel = () => {
    const finca1 = fincas[0]?.nombre || 'Huesito';
    const finca2 = fincas[1]?.nombre || 'El paujil';
    const finca3 = fincas[2]?.nombre || 'San Pedro';
    const conductorEj = conductores[0]?.nombreCompleto || 'Alfredy';

    const plantilla = [
      {
        FECHA: hoyStr,
        FINCA: finca1,
        LITROS: 250,
        CONDUCTOR: conductorEj,
        OBSERVACION: 'Ruta regular matutina',
        ACIDA: 'NO',
      },
      {
        FECHA: hoyStr,
        FINCA: `${finca2} 🐃 BÚFALA`,
        LITROS: 180,
        CONDUCTOR: conductorEj,
        OBSERVACION: 'Leche de búfala con tanque separado',
        ACIDA: 'NO',
      },
      {
        FECHA: hoyStr,
        FINCA: `${finca3} ÁCIDA ($0.6500)`,
        LITROS: 120,
        CONDUCTOR: conductorEj,
        OBSERVACION: 'Leche ácida con precio acordado $0.6500',
        ACIDA: 'SI',
      },
    ];

    const ws = XLSX.utils.json_to_sheet(plantilla);
    ws['!cols'] = [
      { wch: 14 }, // FECHA
      { wch: 30 }, // FINCA
      { wch: 12 }, // LITROS
      { wch: 22 }, // CONDUCTOR
      { wch: 38 }, // OBSERVACION
      { wch: 10 }, // ACIDA
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Tickets_Recoleccion');
    XLSX.writeFile(wb, `Plantilla_Carga_Masiva_Tickets_${hoyStr}.xlsx`);
    toast.success('Plantilla Excel descargada exitosamente');
  };

  const actualizarFincaFilaExcel = (index: number, nuevoFincaId: number, fincaObj?: FincaDto) => {
    setFilasExcel((prev) =>
      prev.map((f) => {
        if (f.index !== index) return f;
        const nombreFinal = fincaObj?.nombre || f.fincaNombre || f.fincaRaw;
        const nuevoTipoLeche =
          f.tipoLeche === 'BUFALA' || (fincaObj?.tipoLeche && fincaObj.tipoLeche.toUpperCase().includes('BUFAL'))
            ? 'BUFALA'
            : 'VACA';

        let precioUSD = f.precioLitroUSDAplicado;
        if (!precioUSD && fincaObj) {
          if (f.esAcida) {
            precioUSD = fincaObj.precioLitroAcidaUSD || fincaObj.precioLitroUSD;
          } else if (nuevoTipoLeche === 'BUFALA') {
            precioUSD = fincaObj.precioBufalaLitroUSD || fincaObj.precioLitroUSD;
          } else {
            precioUSD = fincaObj.precioLitroUSD;
          }
        }

        const esValidoAhora = nuevoFincaId > 0 && f.conductorId > 0 && f.litros > 0 && Boolean(f.fecha);

        return {
          ...f,
          fincaId: nuevoFincaId,
          fincaNombre: nombreFinal,
          fincaObj: fincaObj || f.fincaObj,
          tipoLeche: nuevoTipoLeche,
          precioLitroUSDAplicado: precioUSD,
          esValido: esValidoAhora,
          mensajeValidacion: esValidoAhora
            ? (f.esDuplicado ? f.mensajeValidacion : 'Finca vinculada manualmente. Válida para crear.')
            : (nuevoFincaId <= 0 ? 'Finca no seleccionada.' : f.mensajeValidacion),
        };
      })
    );
  };

  const actualizarConductorFilaExcel = (index: number, nuevoConductorId: number, conductorNombre?: string) => {
    setFilasExcel((prev) =>
      prev.map((f) => {
        if (f.index !== index) return f;
        const camionObj = resolverCamionConductorExcel(nuevoConductorId);
        const camionPlaca = camionObj ? camionObj.placa : 'S/P';
        const camionCapacidad = camionObj ? (camionObj.capacidadLitros || 10000) : 10000;
        const esValidoAhora = f.fincaId > 0 && nuevoConductorId > 0 && f.litros > 0 && Boolean(f.fecha);

        return {
          ...f,
          conductorId: nuevoConductorId,
          conductorNombre: conductorNombre || f.conductorNombre,
          camionId: camionObj ? camionObj.id : null,
          camionPlaca,
          camionCapacidadLitros: camionCapacidad,
          esValido: esValidoAhora,
          mensajeValidacion: esValidoAhora
            ? (f.esDuplicado ? f.mensajeValidacion : 'Chofer y cisterna actualizados.')
            : (nuevoConductorId <= 0 ? 'Chofer no seleccionado.' : f.mensajeValidacion),
        };
      })
    );
  };

  const ejecutarCargaMasivaExcel = async () => {
    if (!filasExcel.length) {
      toast.error('No hay datos para procesar.');
      return;
    }

    const filasAProcesar = filasExcel.filter((f) => {
      if (!f.esValido) return false;
      if (omitirDuplicadosExcel && f.esDuplicado) return false;
      return true;
    });

    if (!filasAProcesar.length) {
      toast.error('No hay filas válidas pendientes por registrar.');
      return;
    }

    const grupos = new Map<string, number>();
    filasAProcesar.forEach((f) => {
      const key = `${f.fecha}_${f.conductorNombre}`;
      grupos.set(key, (grupos.get(key) || 0) + 1);
    });

    const totalLitros = filasAProcesar.reduce((acc, f) => acc + (f.litros || 0), 0);

    const res = await Swal.fire({
      title: '¿Crear Tickets Nuevos?',
      html: `
        <div style="text-align: left; font-size: 13.5px; color: #cbd5e1; background: #1e293b; padding: 14px; border-radius: 12px; line-height: 1.6;">
          <p style="margin: 0 0 6px 0;">🎫 <b>Tickets a generar:</b> ${grupos.size} ticket(s) nuevo(s) (en estado <b>ABIERTO</b>)</p>
          <p style="margin: 0 0 6px 0;">🥛 <b>Paradas de recolección:</b> ${filasAProcesar.length} finca(s)</p>
          <p style="margin: 0 0 6px 0;">📊 <b>Litros totales:</b> ${totalLitros.toLocaleString()} Lts</p>
          <p style="margin: 0; font-size: 12px; color: #94a3b8;">Los tickets se crearán en sus fechas correspondientes para tu verificación y finalización posterior.</p>
        </div>
      `,
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#059669',
      cancelButtonColor: '#64748b',
      confirmButtonText: '🚀 Sí, Crear Tickets Nuevos',
      cancelButtonText: 'Cancelar',
      background: '#0f172a',
      color: '#ffffff',
    });

    if (!res.isConfirmed) return;

    setEjecutandoCargaExcel(true);
    try {
      const payload = {
        filas: filasAProcesar.map((f) => ({
          fecha: f.fecha,
          fincaId: f.fincaId,
          conductorId: f.conductorId,
          camionId: f.camionId,
          litros: f.litros,
          esAcida: f.esAcida,
          tipoLeche: f.tipoLeche,
          precioLitroUSDAplicado: f.precioLitroUSDAplicado,
          observacion: f.observacion,
        })),
      };

      const result = await operacionesApi.ejecutarCargaMasivaExcel(payload.filas);

      await Swal.fire({
        icon: 'success',
        title: '¡Tickets Creados con Éxito!',
        html: `
          <div style="text-align: left; font-size: 13px; color: #cbd5e1; background: #1e293b; padding: 14px; border-radius: 12px;">
            <p>✅ <b>${result.ticketsCreadosCount} Ticket(s) Abierto(s) generado(s)</b></p>
            <p>🥛 <b>${result.paradasCreadasCount} paradas registradas</b> (${result.litrosTotales.toLocaleString()} Lts)</p>
            <ul style="margin: 8px 0 0 16px; padding: 0;">
              ${(result.tickets || [])
                .map((t: any) => `<li>Ticket #${t.ticketId || t.codigoTicket} • ${t.conductorNombre} (${t.fecha?.split('T')[0]}) - ${t.totalLitros.toLocaleString()} Lts</li>`)
                .join('')}
            </ul>
          </div>
        `,
        confirmButtonColor: '#059669',
        background: '#0f172a',
        color: '#ffffff',
      });

      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-fincas-hoy'] });
      setModalExcelMasivo(false);
      setFilasExcel([]);
      setValidacionExcel(null);
      setArchivoExcelNombre(null);
    } catch (err: any) {
      console.error('Error al ejecutar carga masiva Excel:', err);
      toast.error(err.response?.data?.message || 'Error al crear tickets masivos');
    } finally {
      setEjecutandoCargaExcel(false);
    }
  };

  const editarRecoleccionMutation = useMutation({
    mutationFn: async (dto: typeof formEditar) => {
      const totalLts = Number(dto.litros);
      const ltsDiferir = dto.esDiferido ? Number(dto.litrosDiferir || totalLts) : 0;
      if (dto.esDiferido && (ltsDiferir <= 0 || ltsDiferir > totalLts)) {
        throw new Error(`Los litros a diferir deben ser mayores a 0 y menores o iguales a ${totalLts} L`);
      }
      const fechaEdicion = (viajeActivo?.fecha ? viajeActivo.fecha.split('T')[0] : '') || fechaFiltro || hoyStr;
      const poolRegistrosDia = [
        ...(Array.isArray(recolecciones) ? recolecciones : []),
        ...Object.values(fincasTicketsMap || {}).flat(),
      ];
      const dupEdit = buscarDuplicadoDiarioFincaLitros(poolRegistrosDia as any[], {
        fincaId: Number(dto.fincaId),
        fecha: fechaEdicion,
        litros: totalLts,
        tipoLeche: dto.tipoLeche,
        esAcida: dto.esAcida,
        excluirRutaId: Number(dto.id),
      });
      if (dupEdit) {
        throw new Error(
          `Duplicado bloqueado: esta finca ya tiene otro registro el ${fechaEdicion} con exactamente ${totalLts.toLocaleString('es-VE')} L (${dupEdit.tipoDesc}) en ${dupEdit.ticketRef} (${dupEdit.choferNombre}).`
        );
      }
      const res = await operacionesApi.editarRecoleccion(dto.id, {
        fincaId: dto.fincaId,
        litros: totalLts,
        tipoLeche: dto.tipoLeche,
        esAcida: dto.esAcida,
        esDiferido: dto.esDiferido ? ltsDiferir === totalLts : false,
        observacion: dto.observacion,
        fotoComprobante: dto.fotoComprobante || undefined,
        fotosEvidenciaJson: dto.fotosEvidencia && dto.fotosEvidencia.length > 0 ? JSON.stringify(dto.fotosEvidencia) : '',
      });
      if (dto.esDiferido && ltsDiferir > 0) {
        const cicloDest = resolverCicloPorFechaDiferido(dto.fechaDiferido, dto.cicloDestinoId);
        await operacionesApi.diferirLitros(dto.id, {
          litrosDiferir: ltsDiferir,
          cicloDestinoId: cicloDest,
          motivo: dto.observacion || (dto.fechaDiferido ? `Diferido al ${dto.fechaDiferido}` : 'Solicitud del productor'),
          fechaDestino: dto.fechaDiferido || undefined,
        });
      }
      return res;
    },
    onSuccess: async (data) => {
      toast.success(data.message || 'Parada actualizada exitosamente');
      if (viajeActivo?.id) {
        await cargarFincasTicket(viajeActivo.id);
      } else {
        viajes.forEach((v) => cargarFincasTicket(v.id));
      }
      queryClient.invalidateQueries({ queryKey: ['rutas-fincas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      setModalEditarRecoleccion(false);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || err?.message || 'Error al actualizar recolección');
    },
  });

  const eliminarRecoleccionMutation = useMutation({
    mutationFn: (id: number) => operacionesApi.eliminarRecoleccion(id),
    onSuccess: async (data) => {
      toast.success(data.message || 'Parada removida del viaje exitosamente');
      viajes.forEach((v) => cargarFincasTicket(v.id));
      queryClient.invalidateQueries({ queryKey: ['rutas-fincas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al remover parada');
    },
  });

  const limpiarRecoleccionMutation = useMutation({
    mutationFn: (vars: { rutaId: number; controlRutaId?: number }) =>
      operacionesApi.limpiarRecoleccion(vars.rutaId, vars.controlRutaId),
    onSuccess: async (data) => {
      toast.success(data?.message || 'Información de la finca limpiada (marcada como no recogida)');
      viajes.forEach((v) => cargarFincasTicket(v.id));
      queryClient.invalidateQueries({ queryKey: ['rutas-fincas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al limpiar información de la recolección');
    },
  });

  const diferirLitrosMutation = useMutation({
    mutationFn: (vars: { rutaId: number; litrosDiferir: number; cicloDestinoId?: number; motivo?: string }) =>
      operacionesApi.diferirLitros(vars.rutaId, {
        litrosDiferir: vars.litrosDiferir,
        cicloDestinoId: vars.cicloDestinoId,
        motivo: vars.motivo,
      }),
    onSuccess: (data) => {
      toast.success(data?.message || 'Litros diferidos exitosamente');
      queryClient.invalidateQueries({ queryKey: ['rutas-fincas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      viajes.forEach((v) => cargarFincasTicket(v.id));
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al diferir litros');
    },
  });

  const revertirDiferimientoMutation = useMutation({
    mutationFn: (rutaId: number) => operacionesApi.revertirDiferimiento(rutaId),
    onSuccess: (data) => {
      toast.success(data?.message || 'Diferimiento revertido exitosamente');
      queryClient.invalidateQueries({ queryKey: ['rutas-fincas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      viajes.forEach((v) => cargarFincasTicket(v.id));
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al revertir diferimiento');
    },
  });

  const verFotoComprobante = (fotoUrl: string, fincaNombre?: string, litros?: number) => {
    if (!fotoUrl) return;
    Swal.fire({
      title: `<span style="font-size: 17px; font-weight: 800; display: inline-flex; align-items: center; gap: 8px;"><i class="fa-solid fa-receipt" style="color: #3b82f6;"></i> Comprobante: ${fincaNombre || 'Finca'}</span>`,
      html: `
        <div style="text-align: center; margin-top: 8px;">
          <div style="font-size: 13px; color: #94a3b8; margin-bottom: 10px;">
            Volumen Recolectado: <strong style="color: #38bdf8; font-size: 14px;">${(litros || 0).toLocaleString('es-VE')} Lts</strong>
          </div>
          <div style="max-height: 65vh; overflow: auto; border-radius: 12px; background: #020617; padding: 6px; border: 1.5px solid #334155; box-shadow: inset 0 2px 8px rgba(0,0,0,0.5);">
            <img src="${fotoUrl}" alt="Recibo" style="max-width: 100%; height: auto; border-radius: 8px; display: block; margin: 0 auto; box-shadow: 0 4px 12px rgba(0,0,0,0.4);" />
          </div>
          <div style="margin-top: 14px; display: flex; justify-content: center; gap: 10px;">
            <a href="${fotoUrl}" download="comprobante_${fincaNombre || 'finca'}.jpg" target="_blank" rel="noopener noreferrer" 
              style="background: #2563eb; color: #ffffff; padding: 8px 16px; border-radius: 8px; font-size: 12.5px; font-weight: 700; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; box-shadow: 0 2px 6px rgba(37,99,235,0.4);">
              <i class="fa-solid fa-arrow-down"></i> Descargar / Abrir en Pestaña
            </a>
          </div>
        </div>
      `,
      background: '#0f172a',
      color: '#ffffff',
      showCloseButton: true,
      showConfirmButton: false,
      width: '680px',
    });
  };

  const abrirEditarDesdeHistorial = (row: RutaDetalleFinca) => {
    const fMatch = fincas.find((f) => Number(f.id) === Number(row.fincaId));
    const permisos = getPermisosTipoLecheFinca(fMatch);
    const tipoFinal = permisos.esDual ? (row.tipoLeche || permisos.defaultTipo) : permisos.defaultTipo;
    const difDef = getDefaultDiferidoDestino(row.fecha);
    setFormEditar({
      id: row.id,
      fincaId: row.fincaId,
      fincaNombre: row.fincaNombre || `Finca #${row.fincaId}`,
      propietarioNombre: (row as any).propietarioNombre || (row as any).propietario || 'Productor',
      litros: row.litros,
      tipoLeche: tipoFinal,
      esAcida: Boolean(row.esAcida),
      esDiferido: Boolean(row.esDiferido),
      litrosDiferir: Boolean(row.esDiferido) ? row.litros : '',
      fechaDiferido: difDef.fechaDiferido,
      cicloDestinoId: difDef.cicloDestinoId,
      fecha: row.fecha || hoyStr,
      observacion: (row.observacion || '')
        .replace(/Asignada en inicio de ruta\s*\[ORIGEN_PLANIFICACION\]/gi, '')
        .replace(/\[ORIGEN_PLANIFICACION\]/gi, '')
        .replace(/\[ORIGEN_M[OÓ]VIL\]/gi, '')
        .trim(),
      fotoComprobante: row.fotoComprobante || row.FotoComprobante || row.foto || '',
      fotosEvidencia: parseFotosEvidencia((row as any).fotosEvidenciaJson || (row as any).FotosEvidenciaJson),
    });
    setModalEditarRecoleccion(true);
  };

  const handleAbrirDiferir = async (row: RutaDetalleFinca) => {
    const rutaId = row.id;
    const fincaNombre = row.fincaNombre || `Finca #${row.fincaId}`;
    const litrosActuales = Number(row.litros || 0);
    const cicloActualId = Number(row.cicloId || cicloActivo?.id || 0);

    const semanasDisponibles = Array.isArray(ciclos) ? ciclos : [];
    const ciclosSiguientes = semanasDisponibles
      .filter((s: any) => Number(s.id) > cicloActualId)
      .sort((a: any, b: any) => Number(a.id) - Number(b.id));
    const sigCiclo = ciclosSiguientes[0] || null;
    const sigCicloId = sigCiclo ? Number(sigCiclo.id) : (cicloActualId + 1);

    const opcionesCiclosHtml = semanasDisponibles.map((s: any) => {
      const sId = Number(s.id);
      const sel = sId === sigCicloId ? 'selected' : '';
      return `<option value="${sId}" ${sel}>${s.codigo || `Semana ${sId}`}</option>`;
    }).join('');

    const sugeridoDiferir = Math.min(100, Math.max(1, litrosActuales - 1));

    const { value: formValues } = await Swal.fire({
      title: `<span style="font-size: 18px; font-weight: 800; color: #ea580c; display: flex; align-items: center; justify-content: center; gap: 8px;"><i class="fa-solid fa-clock-rotate-left"></i> Diferir Litros para Siguiente Semana</span>`,
      html: `
        <div style="text-align: left; font-size: 13px; color: #cbd5e1; line-height: 1.5;">
          <div style="background: rgba(15, 23, 42, 0.95); border: 1.5px solid #334155; border-radius: 10px; padding: 12px 14px; margin-bottom: 14px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
              <span style="color: #94a3b8; font-size: 12px;">Finca Productora:</span>
              <strong style="color: #38bdf8; font-size: 14px;">${fincaNombre}</strong>
            </div>
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
              <span style="color: #94a3b8; font-size: 12px;">Fecha Recolección:</span>
              <strong style="color: #f1f5f9;">${(row.fecha || '').split('T')[0]}</strong>
            </div>
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <span style="color: #94a3b8; font-size: 12px;">Litros Físicos Recolectados:</span>
              <strong style="color: #10b981; font-size: 16px;">${litrosActuales.toLocaleString('es-VE')} Lts</strong>
            </div>
          </div>

          <div style="margin-bottom: 12px;">
            <label for="swalLitrosDiferir" style="display: block; font-weight: 800; color: #f8fafc; font-size: 13px; margin-bottom: 6px;">
              Litros a pasar para la Siguiente Semana (Diferir):
            </label>
            <input id="swalLitrosDiferir" type="number" min="1" max="${litrosActuales}" value="${sugeridoDiferir}" class="swal2-input" 
              style="width: 100%; box-sizing: border-box; margin: 0; height: 44px; font-size: 16px; font-weight: 800; color: #ea580c; background: #ffffff; border: 2px solid #fdba74; border-radius: 8px; text-align: center;" />
            <small style="display: block; color: #94a3b8; font-size: 11px; margin-top: 4px;">
              * Puede diferir parte o la totalidad de los ${litrosActuales.toLocaleString('es-VE')} Lts.
            </small>
          </div>

          <!-- PREVISUALIZACIÓN EN TIEMPO REAL -->
          <div style="background: rgba(249, 115, 22, 0.1); border: 1.5px solid rgba(249, 115, 22, 0.4); border-radius: 10px; padding: 10px 14px; margin-bottom: 12px; font-size: 12.5px;">
            <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
              <span style="color: #cbd5e1;">Se liquida esta semana (Sem. ${cicloActualId}):</span>
              <strong id="spanPrevLiquidarSemana" style="color: #10b981; font-size: 13.5px;">${(litrosActuales - sugeridoDiferir).toLocaleString('es-VE')} Lts</strong>
            </div>
            <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
              <span style="color: #cbd5e1;">Pasa para liquidar en semana entrante:</span>
              <strong id="spanPrevDiferirSemana" style="color: #f97316; font-size: 13.5px;">${sugeridoDiferir.toLocaleString('es-VE')} Lts</strong>
            </div>
            <div style="display: flex; justify-content: space-between; border-top: 1px dashed rgba(249, 115, 22, 0.3); padding-top: 4px;">
              <span style="color: #94a3b8; font-size: 11.5px;"><i class="fa-solid fa-truck"></i> Camión y Tanque Operativo:</span>
              <strong style="color: #38bdf8; font-size: 12px;">${litrosActuales.toLocaleString('es-VE')} Lts (Físico Intacto)</strong>
            </div>
          </div>

          <div style="margin-bottom: 12px;">
            <label for="swalCicloDestino" style="display: block; font-weight: 800; color: #f8fafc; font-size: 12.5px; margin-bottom: 4px;">
              Semana Operativa Destino para Liquidación:
            </label>
            <select id="swalCicloDestino" class="swal2-select" style="width: 100%; box-sizing: border-box; margin: 0; height: 40px; font-size: 13px; font-weight: 700; background: #ffffff; color: #0f172a; border-radius: 8px;">
              ${opcionesCiclosHtml || `<option value="${sigCicloId}">Siguiente Semana (Semana ${sigCicloId})</option>`}
            </select>
          </div>

          <div>
            <label for="swalMotivoDiferir" style="display: block; font-weight: 800; color: #f8fafc; font-size: 12.5px; margin-bottom: 4px;">
              Motivo / Observación:
            </label>
            <input id="swalMotivoDiferir" type="text" value="Solicitud del productor" class="swal2-input" 
              style="width: 100%; box-sizing: border-box; margin: 0; height: 38px; font-size: 13px; font-weight: 600; color: #0f172a; background: #ffffff; border-radius: 8px;" />
          </div>
        </div>
      `,
      didOpen: () => {
        const inputLitros = document.getElementById('swalLitrosDiferir') as HTMLInputElement;
        const spanLiq = document.getElementById('spanPrevLiquidarSemana');
        const spanDif = document.getElementById('spanPrevDiferirSemana');
        if (inputLitros) {
          inputLitros.addEventListener('input', () => {
            const val = Number(inputLitros.value) || 0;
            const liq = Math.max(0, litrosActuales - val);
            if (spanLiq) spanLiq.innerText = `${liq.toLocaleString('es-VE')} Lts`;
            if (spanDif) spanDif.innerText = `${val.toLocaleString('es-VE')} Lts`;
          });
        }
      },
      background: '#0f172a',
      color: '#ffffff',
      showCancelButton: true,
      confirmButtonText: '<i class="fa-solid fa-check"></i> Confirmar Diferimiento',
      confirmButtonColor: '#ea580c',
      cancelButtonText: 'Cancelar',
      cancelButtonColor: '#475569',
      focusConfirm: false,
      preConfirm: () => {
        const litrosInput = (document.getElementById('swalLitrosDiferir') as HTMLInputElement)?.value;
        const cicloDestinoInput = (document.getElementById('swalCicloDestino') as HTMLSelectElement)?.value;
        const motivoInput = (document.getElementById('swalMotivoDiferir') as HTMLInputElement)?.value;
        const val = Number(litrosInput);
        if (!val || val <= 0) {
          Swal.showValidationMessage('Debe ingresar una cantidad de litros mayor a cero');
          return false;
        }
        return {
          litrosDiferir: val,
          cicloDestinoId: cicloDestinoInput ? Number(cicloDestinoInput) : undefined,
          motivo: motivoInput || 'Solicitud del productor',
        };
      },
    });

    if (formValues) {
      diferirLitrosMutation.mutate({
        rutaId,
        litrosDiferir: formValues.litrosDiferir,
        cicloDestinoId: formValues.cicloDestinoId,
        motivo: formValues.motivo,
      });
    }
  };

  const handleRevertirDiferir = async (row: RutaDetalleFinca) => {
    const result = await Swal.fire({
      title: '¿Revertir Diferimiento?',
      text: `Se reintegrarán los litros a la recolección original de ${row.fincaNombre || 'la finca'}.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Sí, Revertir',
      confirmButtonColor: '#dc2626',
      cancelButtonText: 'Cancelar',
      background: '#0f172a',
      color: '#ffffff',
    });

    if (result.isConfirmed) {
      revertirDiferimientoMutation.mutate(row.id);
    }
  };

  const eliminarTicketMutation = useMutation({
    mutationFn: (ticketId: number) => operacionesApi.eliminarControl(ticketId),
    onSuccess: (data: any) => {
      toast.success(data?.message || 'Ticket eliminado exitosamente');
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-fincas-hoy'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al eliminar el ticket');
    },
  });

  const handleEliminarTicket = async (viaje: ControlRutaDto) => {
    const num = viaje.codigoTicket || viaje.id;
    const { isConfirmed } = await Swal.fire({
      title: `¿Eliminar Ticket #${num}?`,
      text: 'Esta acción cancelará el viaje por completo y no se puede deshacer.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Sí, Eliminar Ticket',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#e11d48',
      cancelButtonColor: '#64748b',
    });
    if (isConfirmed) {
      eliminarTicketMutation.mutate(viaje.id);
    }
  };

  const extraerFechaYmdTicket = (item?: any): string => {
    const raw = item?.fecha ? String(item.fecha).split('T')[0] : '';
    return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : fechaFiltro || hoyStr;
  };

  const formatearFechaCortaDMY = (ymd: string): string => {
    const [y, m, d] = ymd.split('-');
    return y && m && d ? `${d}/${m}/${y}` : ymd;
  };

  const irAReceptoriaConFecha = (item?: any) => {
    if (!canAccessReceptoria) return;
    const f = extraerFechaYmdTicket(item);
    navigate(`/receptoria?fecha=${encodeURIComponent(f)}`);
  };

  const enviarReceptoriaMutation = useMutation({
    mutationFn: (ticketId: number) => operacionesApi.enviarAReceptoria(ticketId, formReceptoria.observacion),
    onSuccess: (data) => {
      const fechaTicketYmd = extraerFechaYmdTicket(viajeActivo);
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      setModalEnviarReceptoria(false);
      if (canAccessReceptoria) {
        Swal.fire({
          icon: 'success',
          title: '¡Despachado a Receptoría!',
          text: data?.message || 'El viaje ha sido enviado a receptoría para pesaje y control.',
          showCancelButton: true,
          confirmButtonText: `🏭 Ir a Receptoría (${formatearFechaCortaDMY(fechaTicketYmd)})`,
          cancelButtonText: 'Seguir en Rutas',
          confirmButtonColor: '#2563eb',
          cancelButtonColor: '#64748b',
        }).then((res) => {
          if (res.isConfirmed) {
            navigate(`/receptoria?fecha=${encodeURIComponent(fechaTicketYmd)}`);
          }
        });
      } else {
        Swal.fire({
          icon: 'success',
          title: '¡Despachado a Receptoría!',
          text: data?.message || 'El viaje ha sido enviado a receptoría para pesaje y control.',
          confirmButtonColor: '#d97706',
          timer: 2800,
          showConfirmButton: false,
        });
      }
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al enviar a receptoría');
    },
  });

  const enviarCompaniaMutation = useMutation({
    mutationFn: (ticketId: number) => {
      const primeraFila = filasEntregaDirecta.find((f) => Number(f.companiaId) > 0 && Number(f.litros) > 0) || filasEntregaDirecta[0] || { companiaId: 0, litros: 0, tipoLeche: 'VACA' };
      return operacionesApi.enviarACompania(ticketId, {
        companiaId: Number(primeraFila.companiaId),
        litrosDespachados: Number(primeraFila.litros || 0),
        observacion: obsEntregaDirecta,
        destinos: filasEntregaDirecta.map((f) => ({
          companiaId: Number(f.companiaId),
          litros: Number(f.litros || 0),
          litrosDespachados: Number(f.litros || 0),
          tipoLeche: f.tipoLeche || 'VACA',
        })),
      });
    },
    onSuccess: (data) => {
      const fechaTicketYmd = extraerFechaYmdTicket(viajeActivo);
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-despachos-hoy'] });
      setModalEnviarCompania(false);
      if (canAccessReceptoria) {
        Swal.fire({
          icon: 'success',
          title: '¡Entrega Registrada Exitosamente!',
          text: data?.message || 'Se registraron los despachos a compañía correctamente.',
          showCancelButton: true,
          confirmButtonText: `🏭 Ir a Receptoría (${formatearFechaCortaDMY(fechaTicketYmd)})`,
          cancelButtonText: 'Seguir en Rutas',
          confirmButtonColor: '#2563eb',
          cancelButtonColor: '#64748b',
        }).then((res) => {
          if (res.isConfirmed) {
            navigate(`/receptoria?fecha=${encodeURIComponent(fechaTicketYmd)}`);
          }
        });
      } else {
        Swal.fire({
          icon: 'success',
          title: '¡Entrega Registrada Exitosamente!',
          text: data?.message || 'Se registraron los despachos a compañía correctamente.',
          confirmButtonColor: '#059669',
          timer: 2800,
          showConfirmButton: false,
        });
      }
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al despachar a compañía');
    },
  });

  const traspasoMutation = useMutation({
    mutationFn: (id: number) => {
      const payload: any = {
        litrosTraspaso: Number(formTraspaso.litrosTraspaso),
        observacion: formTraspaso.observacion,
      };
      if (modoTraspaso === 'EXISTENTE') {
        payload.ticketDestinoId = Number(formTraspaso.ticketDestinoId);
      } else {
        payload.choferDestinoId = Number(traspasoChoferDestinoId);
        payload.fechaDestino = traspasoFechaDestino;
      }
      return operacionesApi.traspasarLeche(id, payload);
    },
    onSuccess: (data) => {
      Swal.fire({
        icon: 'success',
        title: '¡Traspaso Exitoso!',
        text: data?.mensaje || data?.message || 'Se traspasaron exitosamente los litros solicitados.',
        confirmButtonColor: '#0d9488',
        timer: 3500,
        showConfirmButton: true,
        confirmButtonText: 'Entendido',
      });
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      setModalTraspaso(false);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al ejecutar traspaso');
    },
  });

  const cerrarViajeMutation = useMutation({
    mutationFn: (ticketId: number) =>
      operacionesApi.cerrarViaje(ticketId, {
        odometroFinalKm: formCerrar.odometroFinalKm ? Number(formCerrar.odometroFinalKm) : undefined,
        observaciones: formCerrar.observaciones,
      }),
    onSuccess: (data) => {
      toast.success(data.message || 'Viaje finalizado y cerrado exitosamente');
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      setModalCerrarViaje(false);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al cerrar viaje');
    },
  });

  // =========================================================================
  // CÁLCULOS Y PROPIEDADES COMPUTADAS
  // =========================================================================
  const viajesFiltrados = useMemo(() => {
    let list = viajes;
    // Si el usuario es CHOFER, solo puede ver sus propios viajes
    if (esChofer && user) {
      list = list.filter(
        (v) =>
          v.usuarioId === user.id ||
          v.choferId === user.id ||
          (v as any).conductorId === user.id ||
          ((user as any).camionId && v.camionId === (user as any).camionId) ||
          (v.nombreConductor && v.nombreConductor.toLowerCase().includes((user.nombreCompleto || '').toLowerCase())) ||
          (v.choferNombre && v.choferNombre.toLowerCase().includes((user.nombreCompleto || '').toLowerCase()))
      );
    }
    // Filtrado estricto por Fecha Operativa seleccionada
    if (fechaFiltro) {
      list = list.filter((v) => (v.fecha ? String(v.fecha).substring(0, 10) : '') === fechaFiltro);
    }
    // Si el usuario escribe una búsqueda específica (ej: número de ticket), no restringir por estado
    const tieneBusqueda = Boolean(busquedaTexto.trim());

    if (!tieneBusqueda && filtroEstadoTicket === 'activos') {
      list = list.filter((v) => {
        const est = (v.estado || '').toUpperCase();
        const estP = (v.estadoProceso || '').toUpperCase();
        return (
          est !== 'FINALIZADO' &&
          est !== 'CERRADO' &&
          est !== 'ENTREGADO' &&
          est !== 'CUADRADO' &&
          est !== 'AUDITADO' &&
          est !== 'CANCELADO' &&
          estP !== 'CERRADO' &&
          estP !== 'FINALIZADO' &&
          v.procesoActualId !== 4
        );
      });
    }
    // En 'todos' (Histórico Completo) se muestran TODOS los viajes de la fecha (abiertos y finalizados)
    return list;
  }, [viajes, filtroEstadoTicket, esChofer, user, fechaFiltro, busquedaTexto]);

  const despachosFiltrados = useMemo(() => {
    let list = despachos;
    // Si el usuario es CHOFER, solo puede ver los despachos que se le asignaron
    if (esChofer && user) {
      list = list.filter(
        (d) =>
          (d as any).choferId === user.id ||
          (d as any).conductorId === user.id ||
          ((user as any).camionId && d.camionId === (user as any).camionId) ||
          (d.choferNombre && d.choferNombre.toLowerCase().includes((user.nombreCompleto || '').toLowerCase()))
      );
    }
    // Filtrado estricto por Fecha Operativa seleccionada
    if (fechaFiltro) {
      list = list.filter((d) => (d.fecha ? String(d.fecha).substring(0, 10) : '') === fechaFiltro);
    }
    const tieneBusqueda = Boolean(busquedaTexto.trim());
    if (!tieneBusqueda && filtroEstadoTicket === 'activos') {
      list = list.filter((d) => {
        const est = (d.estado || '').toUpperCase();
        const estP = ((d as any).estadoProceso || '').toUpperCase();
        return (
          est !== 'FINALIZADO' &&
          est !== 'CERRADO' &&
          est !== 'ENTREGADO' &&
          est !== 'CUADRADO' &&
          est !== 'AUDITADO' &&
          est !== 'CANCELADO' &&
          estP !== 'CERRADO' &&
          estP !== 'FINALIZADO'
        );
      });
    }
    // En 'todos' (Histórico Completo) se muestran todos los despachos
    return list;
  }, [despachos, filtroEstadoTicket, esChofer, user, fechaFiltro, busquedaTexto]);

  // Precargar automáticamente paradas de los viajes para que las métricas y conteos de paradas
  // se sincronicen reactivamente sin necesidad de hacer clic
  useEffect(() => {
    if (!viajes || viajes.length === 0) return;
    viajes.forEach((v) => {
      if (v.id && !fincasTicketsMap[v.id]) {
        cargarFincasTicket(v.id, true);
      }
    });
  }, [viajes]);

  const ticketsCombinados = useMemo(() => {
    const normRutas = viajesFiltrados.map((v) => ({
      ...v,
      _tipoTicket: 'RUTA' as const,
      _origenBadge: 'RUTA / FINCAS',
      _origenColor: '#0284c7',
      _origenBg: '#e0f2fe',
      _origenBorder: '#bae6fd',
      _origenIcon: 'fa-route',
      _litrosRecogidos: v.totalLitrosFinca || v.totalLitrosRecogidos || 0,
      _litrosEntregados: v.litrosEntregadosCompania || v.totalLitrosReceptoria || v.totalLitrosEntregados || 0,
      _conductor: v.choferNombre || v.nombreConductor || 'Sin asignar',
    }));

    const normDespachos = despachosFiltrados.map((d) => {
      const comp = (d.nombreCompania || d.companiaNombre || '').toUpperCase();
      const esSalida = comp !== '' && !comp.includes('RECEPTOR') && !comp.includes('PLANTA');
      const esConfirmado =
        (d.litrosRecibidosCompania != null && Number(d.litrosRecibidosCompania) > 0) ||
        (d.litrosConfirmados != null && Number(d.litrosConfirmados) > 0) ||
        (d as any).procesoActualId === 4 ||
        d.estado === 'FINALIZADO' ||
        d.estado === 'CONFIRMADO';

      return {
        id: d.id,
        controlRutaId: d.controlRutaId,
        codigoTicket: String(d.id),
        fecha: d.fecha,
        camionPlaca: d.camionPlaca,
        camionId: d.camionId,
        observacion: d.observaciones || d.observacion,
        estado: esConfirmado ? 'FINALIZADO' : 'RECEPCIONADO',
        _tipoTicket: (esSalida ? 'SALIDAS' : 'RECEPTORIA') as 'SALIDAS' | 'RECEPTORIA',
        _origenBadge: esSalida ? 'SALIDA' : 'RECEPTORÍA',
        _origenColor: esSalida ? '#dc2626' : '#9333ea',
        _origenBg: esSalida ? '#fef2f2' : '#f3e8ff',
        _origenBorder: esSalida ? '#fecaca' : '#e9d5ff',
        _origenIcon: esSalida ? 'fa-industry' : 'fa-building-wheat',
        _litrosRecogidos: d.litrosDespachados || 0,
        _litrosEntregados: d.litrosRecibidosCompania || d.litrosConfirmados || 0,
        _conductor: d.choferNombre || d.nombreConductor || 'Chofer Asignado',
        nombreCompania: d.nombreCompania || d.companiaNombre,
        fotoReciboUrl: d.fotoReciboUrl || (d as any).fotoReciboCompania || '',
        esSalida,
        esConfirmado,
      };
    });

    let combinados: any[] = [];
    if (filtroOrigenTicket === 'RUTA') combinados = normRutas;
    else if (filtroOrigenTicket === 'RECEPTORIA') combinados = normDespachos.filter((d) => !d.esSalida);
    else if (filtroOrigenTicket === 'SALIDAS') combinados = normDespachos.filter((d) => d.esSalida);
    else {
      // Evitar duplicación visual: si un despacho a Receptoría ya está representado por su Ticket de Ruta (mismo controlRutaId)
      // en normRutas, no renderizar una segunda tarjeta duplicada en la vista "Todos".
      const rutaIdsEnVista = new Set(normRutas.map((r) => Number(r.id)).filter((id) => id > 0));
      const despachosSinEspejo = normDespachos.filter(
        (d) => d.esSalida || !d.controlRutaId || !rutaIdsEnVista.has(Number(d.controlRutaId))
      );
      combinados = [...normRutas, ...despachosSinEspejo];
    }

    if (busquedaTexto.trim()) {
      const q = busquedaTexto.toLowerCase();
      combinados = combinados.filter(
        (t) =>
          String(t.id).includes(q) ||
          String(t.codigoTicket || '').toLowerCase().includes(q) ||
          String(t._conductor || '').toLowerCase().includes(q) ||
          String(t.camionPlaca || '').toLowerCase().includes(q) ||
          String(t.rutaLogisticaNombre || t.rutaNombre || '').toLowerCase().includes(q) ||
          String(t.nombreCompania || '').toLowerCase().includes(q)
      );
    }

    return combinados;
  }, [viajesFiltrados, despachosFiltrados, filtroOrigenTicket, busquedaTexto]);

  const contarTabs = useMemo(() => {
    const q = busquedaTexto.trim().toLowerCase();
    const coincide = (t: any) =>
      !q ||
      String(t.id).includes(q) ||
      String(t.codigoTicket || '').toLowerCase().includes(q) ||
      String(t._conductor || t.choferNombre || t.nombreConductor || '').toLowerCase().includes(q) ||
      String(t.camionPlaca || '').toLowerCase().includes(q) ||
      String(t.rutaLogisticaNombre || t.rutaNombre || '').toLowerCase().includes(q) ||
      String(t.nombreCompania || t.companiaNombre || '').toLowerCase().includes(q);

    const rutas = viajesFiltrados.filter(coincide);
    const receptoria = despachosFiltrados.filter((d: any) => {
      const comp = (d.nombreCompania || d.companiaNombre || '').toUpperCase();
      const esSalida = comp !== '' && !comp.includes('RECEPTOR') && !comp.includes('PLANTA');
      return !esSalida && coincide(d);
    });
    const salidas = despachosFiltrados.filter((d: any) => {
      const comp = (d.nombreCompania || d.companiaNombre || '').toUpperCase();
      const esSalida = comp !== '' && !comp.includes('RECEPTOR') && !comp.includes('PLANTA');
      return esSalida && coincide(d);
    });

    return {
      todos: rutas.length + receptoria.length + salidas.length,
      rutas: rutas.length,
      receptoria: receptoria.length,
      salidas: salidas.length,
    };
  }, [viajesFiltrados, despachosFiltrados, busquedaTexto]);

  // Lista filtrada para Detalle por Fincas (Filtros por Chofer y Finca)
  const recoleccionesFiltradas = useMemo(() => {
    return recolecciones.filter((r: any) => {
      // 0. Filtro estricto por Fecha Operativa seleccionada (nunca mezclar fechas diferentes)
      if (fechaFiltro) {
        const fechaItem = r.fecha ? String(r.fecha).substring(0, 10) : '';
        if (fechaItem && fechaItem !== fechaFiltro) return false;
      }

      // Si el usuario es CHOFER, solo ve sus propias paradas
      if (esChofer && user) {
        const itemChoferId = Number(r.conductorId ?? r.ConductorId ?? r.usuarioId ?? r.UsuarioId ?? 0);
        const nomChoferItem = (r.conductorNombre || r.ConductorNombre || '').toLowerCase().trim();
        const miNombre = (user.nombreCompleto || '').toLowerCase().trim();
        if (itemChoferId > 0) {
          if (itemChoferId !== user.id) return false;
        } else if (nomChoferItem && miNombre) {
          if (!nomChoferItem.includes(miNombre) && !miNombre.includes(nomChoferItem)) return false;
        }
      }

      // 1. Filtro por Finca Ganadera
      if (filtroDetalleFincaId && filtroDetalleFincaId > 0) {
        const itemFincaId = Number(r.fincaId ?? r.FincaId ?? 0);
        if (itemFincaId !== filtroDetalleFincaId) return false;
      }

      // 2. Filtro por Chofer / Conductor
      if (filtroDetalleChoferId && filtroDetalleChoferId > 0) {
        const itemChoferId = Number(r.conductorId ?? r.ConductorId ?? r.usuarioId ?? r.UsuarioId ?? 0);
        if (itemChoferId > 0) {
          if (itemChoferId !== filtroDetalleChoferId) return false;
        } else {
          // Búsqueda por nombre de conductor si no viene el ID numérico en el registro
          const choferObj = conductores.find((c: any) => c.id === filtroDetalleChoferId);
          if (choferObj) {
            const nomChoferFiltro = (choferObj.nombreCompleto || choferObj.nombre || '').toLowerCase().trim();
            const nomChoferItem = (r.conductorNombre || r.ConductorNombre || '').toLowerCase().trim();
            if (!nomChoferItem || (!nomChoferItem.includes(nomChoferFiltro) && !nomChoferFiltro.includes(nomChoferItem))) {
              return false;
            }
          }
        }
      }

      return true;
    }).sort((a: any, b: any) => {
      const ltsA = Number(a.litros || a.Litros || 0);
      const ltsB = Number(b.litros || b.Litros || 0);
      const recA = ltsA > 0;
      const recB = ltsB > 0;
      if (recA && !recB) return -1;
      if (!recA && recB) return 1;
      if (recA && recB) {
        const timeA = new Date(a.createdAt || a.CreatedAt || a.fecha || 0).getTime();
        const timeB = new Date(b.createdAt || b.CreatedAt || b.fecha || 0).getTime();
        if (timeA !== timeB) return timeB - timeA;
        return (Number(b.id) || 0) - (Number(a.id) || 0);
      }
      return (Number(b.id) || 0) - (Number(a.id) || 0);
    });
  }, [recolecciones, filtroDetalleFincaId, filtroDetalleChoferId, conductores, fechaFiltro, esChofer, user]);

  // Totales generales para Detalle por Fincas (calculados según los filtros aplicados)
  const totalesRecoleccion = useMemo(() => {
    let vaca = 0;
    let bufala = 0;
    let acida = 0;
    recoleccionesFiltradas.forEach((r) => {
      const lts = Number(r.litros || (r as any).Litros || 0);
      const tipo = (r.tipoLeche || (r as any).TipoLeche || '').toUpperCase();
      const esBuf = tipo.includes('BUFAL');
      if (esBuf) bufala += lts;
      else vaca += lts;
      if (r.esAcida || (r as any).EsAcida) acida += lts;
    });
    return { vaca, bufala, acida, total: vaca + bufala };
  }, [recoleccionesFiltradas]);

  // Totales de flota para tarjetas KPI superiores
  const kpisFlota = useMemo(() => {
    const salidasExternas = despachos.filter((d: any) => {
      const comp = (d.nombreCompania || d.companiaNombre || '').toUpperCase();
      return comp !== '' && !comp.includes('RECEPTOR') && !comp.includes('PLANTA');
    });
    const totalViajes = viajes.length + salidasExternas.length;
    const activosEnRuta = viajes.filter((v) => v.procesoActualId === 1 && v.estado !== 'FINALIZADO' && v.estado !== 'CERRADO').length;
    const totalRecogido = viajes.reduce((acc, v) => acc + Number(v.totalLitrosFinca || v.totalLitrosRecogidos || 0), 0);
    const totalDespachado = despachos.reduce((acc, d) => acc + Number(d.litrosDespachados || 0), 0);
    return { totalViajes, activosEnRuta, totalRecogido, totalDespachado };
  }, [viajes, despachos]);

  // Validación y cálculo dinámico de capacidad en Iniciar Viaje (con Fincas personalizadas y tolerancia ±15%)
  const calculoCapacidadModal = useMemo(() => {
    const rIds = formIniciar.rutasLogisticasIds;
    const camion = camiones.find((c) => c.id === formIniciar.camionId);
    const capacidad = camion?.capacidadLitros || 0;

    // Fincas activas: si hay fincas seleccionadas explícitas, usamos esas; si no y hay rutas, usamos las de las rutas
    let fincasActivas: any[] = [];
    if (fincasSeleccionadasIniciar.length > 0) {
      fincasActivas = fincas.filter((f) => fincasSeleccionadasIniciar.includes(f.id));
    } else if (rIds.length > 0) {
      fincasActivas = fincas.filter((f) => f.rutaId && rIds.includes(f.rutaId));
    }

    if (fincasActivas.length === 0 && rIds.length === 0) {
      return {
        rutasSeleccionadas: [],
        fincasDeRutas: [],
        litrosEstimados: 0,
        capacidad,
        diferencia: 0,
        porcentajeDesviacion: 0,
        porcentajeLlenado: 0,
        estado: 'MODO_LIBRE',
      };
    }

    const litrosEstimados = fincasActivas.reduce((acc, f) => acc + getPromedioFinca(f.id, f), 0);

    let diferencia = 0;
    let porcentajeDesviacion = 0;
    let porcentajeLlenado = 0;
    let estado: 'OPTIMO' | 'EXCESO' | 'BAJO' = 'OPTIMO';

    if (capacidad > 0) {
      diferencia = litrosEstimados - capacidad;
      porcentajeDesviacion = ((litrosEstimados - capacidad) / capacidad) * 100;
      porcentajeLlenado = Math.min(Math.round((litrosEstimados / capacidad) * 100), 200);
      const tol = Number(formIniciar.toleranciaPorcentaje) || 15;
      if (porcentajeDesviacion > tol) {
        estado = 'EXCESO';
      } else if (porcentajeDesviacion < -tol) {
        estado = 'BAJO';
      } else {
        estado = 'OPTIMO';
      }
    }

    return {
      rutasSeleccionadas: rutasLogistica.filter((r) => rIds.includes(r.id)),
      fincasDeRutas: fincasActivas,
      litrosEstimados,
      capacidad,
      diferencia,
      porcentajeDesviacion,
      porcentajeLlenado,
      estado,
    };
  }, [formIniciar.rutasLogisticasIds, fincasSeleccionadasIniciar, formIniciar.camionId, formIniciar.toleranciaPorcentaje, fincas, camiones, rutasLogistica, mapaPromediosFincas]);

  // Lista de fincas relevantes para el modal de Iniciar Viaje (para modificar la logística antes de iniciar)
  const fincasModalIniciarDisponibles = useMemo(() => {
    const rIds = formIniciar.rutasLogisticasIds;
    let base = fincas;
    if (!mostrarTodasLasFincasIniciar && rIds.length > 0) {
      base = fincas.filter((f) => f.rutaId && rIds.includes(f.rutaId));
    }
    if (!busquedaFincaIniciar.trim()) return base;
    const q = busquedaFincaIniciar.toLowerCase().trim();
    return base.filter((f) => {
      const nom = String(f.nombre || '').toLowerCase();
      const prod = String((f as any).productorNombre || (f as any).propietarioNombre || '').toLowerCase();
      const cod = String((f as any).codigo || f.id || '').toLowerCase();
      return nom.includes(q) || prod.includes(q) || cod.includes(q);
    });
  }, [fincas, formIniciar.rutasLogisticasIds, mostrarTodasLasFincasIniciar, busquedaFincaIniciar]);

  // TOGGLE DE ACORDEÓN EN TARJETAS
  const toggleAcordeonFincas = (ticketId: number) => {
    setFincasExpandidas((prev) => {
      const willExpand = !prev[ticketId];
      if (willExpand) {
        cargarFincasTicket(ticketId);
      }
      return {
        ...prev,
        [ticketId]: willExpand,
      };
    });
  };

  // TIMELAPSE DATA COMPUTED
  const timelapseData = useMemo(() => {
    if (!viajeTimelapse) return null;

    const estadoUpper = String(viajeTimelapse.estado || '').trim().toUpperCase();
    const codigoProcUpper = String(viajeTimelapse.codigoProceso || '').trim().toUpperCase();
    const esFinalizado =
      estadoUpper === 'FINALIZADO' ||
      estadoUpper === 'CERRADO' ||
      estadoUpper === 'ENTREGADO' ||
      estadoUpper === 'CUADRADO' ||
      codigoProcUpper === 'FINALIZADO' ||
      codigoProcUpper === 'CERRADO' ||
      (viajeTimelapse.procesoActualId || 1) >= 4;

    const parsedRutasActivas = (() => {
      const obs = viajeTimelapse.observacion || '';
      const match = obs.match(/\[RUTAS:([^\]]+)\]/);
      if (match) {
        return match[1].split(',').map((id: string) => Number(id.trim())).filter((x: number) => x > 0);
      }
      return viajeTimelapse.rutaLogisticaId ? [Number(viajeTimelapse.rutaLogisticaId)] : [];
    })();
    const tieneRuta = parsedRutasActivas.length > 0;
    const camionMatch = camiones.find((c) => c.id === viajeTimelapse.camionId || c.placa === viajeTimelapse.camionPlaca);
    const capacidadMax = camionMatch?.capacidadLitros || viajeTimelapse.capacidadCamionLitros || 10000;

    const paradasDelTicket = (Array.isArray(fincasTicketsMap[viajeTimelapse.id]) && fincasTicketsMap[viajeTimelapse.id].length > 0)
      ? fincasTicketsMap[viajeTimelapse.id]
      : recolecciones.filter((r) => r.controlRutaId != null && Number(r.controlRutaId) === Number(viajeTimelapse.id));

    // Aislamiento estricto por ControlRutaId: NUNCA heredar fincas/planificaciones de otros tickets del mismo chofer en el mismo día
    const planCorrespondiente = planificaciones.find(
      (p) => Number(p.controlRutaId) === Number(viajeTimelapse.id)
    );

    // REGLA FUNDAMENTAL: Solo las paradas con LITROS > 0 son RECOLECTADAS (VERDE)
    const paradasRecolectadas = paradasDelTicket.filter(
      (item) => Number(item.litros || (item as any).Litros || (item as any).litrosLeche || 0) > 0
    );

    const visitadas = [...paradasRecolectadas]
      .sort((a, b) => {
        const timeA = getTimestampParada(a);
        const timeB = getTimestampParada(b);
        if (timeA !== timeB) return timeA - timeB;
        return (a.id || 0) - (b.id || 0);
      });

    let acumulado = 0;
    const paradasConIntervalo = visitadas.map((item, idx) => {
      const litrosItem = Number(item.litros || (item as any).Litros || (item as any).litrosLeche || 0);
      acumulado += litrosItem;
      const fechaActual = new Date(item.createdAt || (item as any).CreatedAt || item.fecha);
      let minutosDesdeAnterior: number | null = null;
      if (idx > 0) {
        const fechaAnt = new Date(visitadas[idx - 1].createdAt || (visitadas[idx - 1] as any).CreatedAt || visitadas[idx - 1].fecha);
        const diffMs = fechaActual.getTime() - fechaAnt.getTime();
        minutosDesdeAnterior = Math.max(0, Math.round(diffMs / (1000 * 60)));
      }
      return {
        ...item,
        litros: litrosItem,
        acumulado,
        minutosDesdeAnterior,
        porcentajeCarga: Math.min(100, Math.round((acumulado / capacidadMax) * 100)),
      };
    });

    const idsRecolectadas = new Set(visitadas.map((v) => Number(v.fincaId || (v as any).FincaId)));

    // REGLA FUNDAMENTAL: PARADAS PENDIENTES (GRIS CON BOTÓN AGREGAR LITROS)
    // Nunca se crean filas con 0 litros en BD: solo se registran fincas CON litros.
    // Por eso las pendientes SIEMPRE se calculan desde el plan exacto del ticket (o sus rutas asignadas)
    // descontando las fincas que ya fueron recolectadas (idsRecolectadas).
    const pendientesMap = new Map<number, any>();
    if (!esFinalizado) {
      // 1. Si existen filas legacy con 0 litros en el ticket, incluirlas
      for (const p of paradasDelTicket) {
        const ltsP = Number(p.litros || (p as any).Litros || (p as any).litrosLeche || 0);
        const fId = Number(p.fincaId || (p as any).FincaId);
        if (ltsP <= 0 && fId > 0 && !idsRecolectadas.has(fId) && !pendientesMap.has(fId)) {
          const fObj = fincas.find((f) => f.id === fId);
          pendientesMap.set(fId, {
            id: fId,
            nombre: p.fincaNombre || fObj?.nombre || `Finca #${fId}`,
            propietario: p.propietarioNombre || fObj?.propietario || 'No especificado',
            promedioLitrosDiarios: fObj?.promedioLitrosDiarios || (fObj as any)?.promedioLitros || 0,
            tipoLeche: p.tipoLeche || fObj?.tipoLeche || 'VACA',
          });
        }
      }

      // 2. Plan explícito del ticket (Plan Fincas / Planificación Rutas-Choferes)
      if (planCorrespondiente && Array.isArray(planCorrespondiente.listaFincasIds) && planCorrespondiente.listaFincasIds.length > 0) {
        for (const fId of planCorrespondiente.listaFincasIds) {
          if (fId > 0 && !idsRecolectadas.has(fId) && !pendientesMap.has(fId)) {
            const fObj = fincas.find((f) => f.id === fId);
            pendientesMap.set(fId, {
              id: fId,
              nombre: fObj?.nombre || `Finca #${fId}`,
              propietario: fObj?.propietario || fObj?.propietarioNombre || 'No especificado',
              promedioLitrosDiarios: fObj?.promedioLitrosDiarios || (fObj as any)?.promedioLitros || 0,
              tipoLeche: fObj?.tipoLeche || 'VACA',
            });
          }
        }
      } else if (parsedRutasActivas.length > 0) {
        // 3. Sin plan personalizado: usar las fincas activas asignadas a las rutas logísticas del ticket
        const rutasSet = new Set(parsedRutasActivas.map((id: number) => Number(id)));
        const idsRutasFincas = new Set<number>();
        for (const r of rutasLogistica) {
          if (!rutasSet.has(Number(r.id))) continue;
          const fincasArr = (r as any).fincas || (r as any).fincasAsignadas || [];
          if (Array.isArray(fincasArr)) {
            for (const item of fincasArr) {
              const fid = typeof item === 'number' ? item : Number(item?.id ?? item?.fincaId ?? item?.FincaId ?? 0);
              if (fid > 0) idsRutasFincas.add(fid);
            }
          }
        }
        for (const fObj of fincas) {
          if (fObj.activo === false) continue;
          const pertenece =
            rutasSet.has(Number(fObj.rutaId || 0)) ||
            idsRutasFincas.has(Number(fObj.id));
          if (pertenece && !idsRecolectadas.has(Number(fObj.id)) && !pendientesMap.has(Number(fObj.id))) {
            pendientesMap.set(Number(fObj.id), {
              id: Number(fObj.id),
              nombre: fObj.nombre || `Finca #${fObj.id}`,
              propietario: fObj.propietario || fObj.propietarioNombre || 'No especificado',
              promedioLitrosDiarios: fObj.promedioLitrosDiarios || (fObj as any)?.promedioLitros || 0,
              tipoLeche: fObj.tipoLeche || 'VACA',
            });
          }
        }
      }
    }
    const pendientes: any[] = Array.from(pendientesMap.values());

    const totalLitrosCalculado = paradasConIntervalo.length > 0 ? paradasConIntervalo[paradasConIntervalo.length - 1].acumulado : 0;
    const totalLitros = totalLitrosCalculado > 0 ? totalLitrosCalculado : (viajeTimelapse.totalLitrosFinca || viajeTimelapse.totalLitrosReceptoria || 0);
    const porcentajeLlenado = Math.min(100, Math.round((totalLitros / capacidadMax) * 100));

    const nombresRutas = parsedRutasActivas
      .map((id: number) => rutasLogistica.find((r) => r.id === id)?.nombre || `Ruta #${id}`)
      .join(', ');

    const estaEnReceptoria = Boolean(
      (viajeTimelapse.procesoActualId != null && viajeTimelapse.procesoActualId >= 2) ||
      (viajeTimelapse.litrosEntregadosCompania != null && Number(viajeTimelapse.litrosEntregadosCompania) > 0) ||
      (viajeTimelapse.totalLitrosReceptoria != null && Number(viajeTimelapse.totalLitrosReceptoria) > 0) ||
      viajeTimelapse.estado === 'EN_RECEPTORIA' ||
      viajeTimelapse.estado === 'RECEPCIONADO' ||
      viajeTimelapse.estado === 'CAMINO A COMPAÑIA' ||
      viajeTimelapse.estado === 'POR VERIFICACIÓN'
    );

    return {
      esFinalizado,
      estaEnReceptoria,
      tieneRuta,
      rutaNombre: nombresRutas || viajeTimelapse.rutasLogisticasNombres || viajeTimelapse.rutaLogisticaNombre || (tieneRuta ? `Ruta #${viajeTimelapse.rutaLogisticaId}` : 'LIBRE'),
      chofer: viajeTimelapse.choferNombre || viajeTimelapse.nombreConductor || 'Sin Asignar',
      camion: camionMatch ? `${camionMatch.placa} (${camionMatch.capacidadLitros.toLocaleString()} Lts)` : viajeTimelapse.camionPlaca || 'Cisterna',
      capacidadMax,
      totalLitros,
      porcentajeLlenado,
      paradas: paradasConIntervalo,
      pendientes: esFinalizado ? [] : pendientes,
      totalParadasEstimadas: paradasConIntervalo.length + (esFinalizado ? 0 : pendientes.length),
    };
  }, [viajeTimelapse, fincasTicketsMap, recolecciones, fincas, camiones, planificaciones, rutasLogistica]);

  const abrirTimelapse = async (viaje: ControlRutaDto) => {
    setBusquedaTimelapse('');
    setViajeTimelapse(viaje);
    setModalTimelapse(true);
    await cargarFincasTicket(viaje.id);
  };

  const handleAbrirReceptoria = async (item: any) => {
    let fincasT = fincasTicketsMap[item.id] || [];
    if (!fincasT || fincasT.length === 0) {
      fincasT = await cargarFincasTicket(item.id, true);
    }
    const fincasConLitros = (fincasT || []).filter((f: any) => Number(f.litros || f.Litros || 0) > 0);
    const totalLts = fincasConLitros.reduce((a: number, f: any) => a + Number(f.litros || f.Litros || 0), 0);
    if (fincasConLitros.length === 0 || totalLts <= 0) {
      toast.error('No se puede enviar a Receptoría un ticket sin fincas ni litros asociados. Registra al menos una finca con litros primero.');
      return;
    }
    setViajeActivo(item);
    setFormReceptoria({ observacion: '' });
    setModalEnviarReceptoria(true);
  };

  const handleAbrirCompania = async (item: any) => {
    let fincasT = fincasTicketsMap[item.id] || [];
    if (!fincasT || fincasT.length === 0) {
      fincasT = await cargarFincasTicket(item.id, true);
    }
    const fincasConLitros = (fincasT || []).filter((f: any) => Number(f.litros || f.Litros || 0) > 0);
    const totalCamion = fincasConLitros.reduce((a: number, f: any) => a + Number(f.litros || f.Litros || 0), 0);
    if (fincasConLitros.length === 0 || totalCamion <= 0) {
      toast.error('No se puede despachar un ticket sin fincas ni litros asociados. Registra al menos una finca con litros primero.');
      return;
    }
    setViajeActivo(item);
    const yaAsignado = item._litrosEntregados || 0;
    const faltante = Math.max(0, totalCamion - yaAsignado);

    // Identificar compañías por defecto para Receptoría y Transporte
    const compRecep = companias.find((c) => {
      const nom = (c.nombre || '').toUpperCase();
      return nom.includes('RECEPTORIA') || nom.includes('RECEPTORÍA') || esReceptoriaPrincipal(c);
    });

    const compTranspDefault = companias.find((c) => {
      const ts = Number((c as any).tipoServicioId || 1);
      return ts === 2;
    }) || companias.find((c) => !esReceptoriaPrincipal(c));

    // Detectar si alguna finca del ticket tiene compañía asignada
    let compTicketTranspId: number | undefined = undefined;
    const fincaConCompTransp = fincasT.find(
      (x: any) => Number(x.tipoServicioId || x.TipoServicioId) === 2 && (x.companiaId || x.CompaniaId)
    );
    if (fincaConCompTransp) {
      compTicketTranspId = Number(fincaConCompTransp.companiaId || fincaConCompTransp.CompaniaId);
    }
    if (!compTicketTranspId && compTranspDefault) {
      compTicketTranspId = compTranspDefault.id;
    }

    // Agrupar por destino (Compañía), tipo de leche y origen (Ruta vs Transporte vs Ácida)
    const destinosAgrupados: Record<string, FilaEntregaDirecta> = {};

    if (fincasT && fincasT.length > 0) {
      fincasT.forEach((f: any) => {
        const rawTipo = (f.tipoLeche || f.TipoLeche || 'VACA').toUpperCase();
        const isBuf = rawTipo.includes('BUFAL');
        const obs = (f.observacion || f.Observacion || '').toUpperCase();
        const esAcida =
          f.esAcida === true ||
          f.EsAcida === true ||
          f.esAcida === 1 ||
          f.EsAcida === 1 ||
          String(f.esAcida).toLowerCase() === 'true' ||
          String(f.EsAcida).toLowerCase() === 'true' ||
          rawTipo.includes('ACID') ||
          rawTipo.includes('ÁCID') ||
          rawTipo.includes('MALA') ||
          obs.includes('[ACIDA]') ||
          obs.includes('[LECHE ÁCIDA]') ||
          obs.includes('[LECHE ACIDA]') ||
          obs.includes('ÁCIDA') ||
          obs.includes('ACIDA') ||
          obs.includes('MALA');

        const tipo = esAcida ? (isBuf ? 'BUFALA_ACIDA' : 'ACIDA') : (isBuf ? 'BUFALA' : 'VACA');
        const lts = Number(f.litros || f.Litros || 0);
        const tipoServ = Number(f.tipoServicioId || f.TipoServicioId || 1);
        const compFincaId = Number(f.companiaId || f.CompaniaId) || 0;

        let targetCompId: number = 0;
        let origenServ: 'RUTA' | 'TRANSPORTE' | 'ACIDA' = 'RUTA';

        if (esAcida) {
          origenServ = 'ACIDA';
          targetCompId = compRecep ? compRecep.id : (compFincaId || (companias[0]?.id || 0));
        } else if (tipoServ === 1) {
          origenServ = 'RUTA';
          targetCompId = compRecep ? compRecep.id : (compFincaId || (companias[0]?.id || 0));
        } else {
          // tipoServ === 2 (TRANSPORTE)
          origenServ = 'TRANSPORTE';
          targetCompId = compFincaId || compTicketTranspId || (companias[0]?.id || 0);
        }

        const key = `${targetCompId}_${tipo}_${origenServ}`;
        if (!destinosAgrupados[key]) {
          destinosAgrupados[key] = {
            companiaId: targetCompId,
            litros: 0,
            tipoLeche: tipo,
            origenServicio: origenServ,
            origenFincasCount: 0,
          };
        }
        destinosAgrupados[key].litros = Number(destinosAgrupados[key].litros) + lts;
        destinosAgrupados[key].origenFincasCount = (destinosAgrupados[key].origenFincasCount || 0) + 1;
      });
    }

    const filas = Object.values(destinosAgrupados).filter((d) => Number(d.litros) > 0);

    if (filas.length > 0) {
      setFilasEntregaDirecta(filas);
    } else {
      setFilasEntregaDirecta([
        {
          companiaId: item.companiaDestinoId || compRecep?.id || (companias.length > 0 ? companias[0].id : 0),
          litros: faltante > 0 ? faltante : totalCamion,
          tipoLeche: 'VACA',
          origenServicio: 'RUTA',
        },
      ]);
    }

    setObsEntregaDirecta('');
    setModalEnviarCompania(true);
  };

  const handleAbrirTraspaso = (item: any) => {
    setViajeActivo(item);
    const fincasT = fincasTicketsMap[item.id] || [];
    const totalCamion = item._litrosRecogidos > 0 ? item._litrosRecogidos : fincasT.reduce((a: number, f: any) => a + Number(f.litros || f.Litros || 0), 0);
    const yaAsignado = item._litrosEntregados || 0;
    const ltsDisponibles = Math.max(0, totalCamion - yaAsignado);

    setModoTraspaso('EXISTENTE');
    setFormTraspaso({
      ticketDestinoId: 0,
      choferDestinoId: 0,
      litrosTraspaso: ltsDisponibles > 0 ? ltsDisponibles : totalCamion,
      observacion: '',
    });
    setTraspasoChoferDestinoId(0);
    setTraspasoFechaDestino(hoyStr);
    setModalTraspaso(true);
  };

  // =========================================================================
  // COLUMNAS TABLA DETALLE POR FINCAS (HISTORIAL / BUSCADOR - SOLO LECTURA)
  // =========================================================================
  const columnsRecolecciones: ColumnDef<RutaDetalleFinca>[] = [
    {
      header: 'HORA / REGISTRO',
      accessorKey: 'fecha',
      sortable: true,
      cell: (row) => {
        const timeStamp = row.createdAt || (row as any).CreatedAt;
        const horaStr = timeStamp
          ? new Date(timeStamp).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })
          : row.horaRecoleccion || 'En campo';
        return (
          <div>
            <span style={{ fontWeight: 800, color: '#0f172a', fontSize: '12.5px' }}>
              {row.fecha ? new Date(row.fecha).toLocaleDateString('es-VE') : '-'}
            </span>
            <span style={{ fontSize: '11px', color: '#2563eb', display: 'flex', alignItems: 'center', gap: '3px', fontWeight: 700, marginTop: '2px' }}>
              <i className="fa-regular fa-clock" style={{ fontSize: '10px' }}></i> {horaStr}
            </span>
          </div>
        );
      },
    },
    {
      header: 'TICKET / VIAJE',
      sortable: true,
      cell: (row) => (
        <span style={{ fontFamily: 'monospace', fontWeight: 800, color: '#4f46e5', fontSize: '13px' }}>
          {row.ticketCodigo || (row.controlRutaId ? `#${row.controlRutaId}` : 'Directo')}
        </span>
      ),
    },
    {
      header: 'CONDUCTOR',
      accessorKey: 'conductorNombre',
      sortable: true,
      cell: (row) => (
        <div style={{ fontSize: '12.5px', color: '#334155', fontWeight: 700 }}>
          <i className="fa-regular fa-user" style={{ color: '#64748b', marginRight: '5px' }}></i>
          {row.conductorNombre || 'Sin asignar'}
        </div>
      ),
    },
    {
      header: 'FINCA PRODUCTORA',
      accessorKey: 'fincaNombre',
      sortable: true,
      cell: (row) => (
        <div>
          <div style={{ fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <i className="fa-solid fa-cow" style={{ color: '#10b981' }}></i>
            {row.fincaNombre || `Finca #${row.fincaId}`}
          </div>
          {(row.propietarioNombre || row.propietario) && (
            <span style={{ fontSize: '11.5px', color: '#64748b' }}>{row.propietarioNombre || row.propietario}</span>
          )}
        </div>
      ),
    },
    {
      header: 'LITROS RECOGIDOS',
      accessorKey: 'litros',
      sortable: true,
      cell: (row) => (
        <div>
          <span style={{ fontWeight: 800, color: '#2563eb', fontSize: '14px' }}>
            {(row.litros || 0).toLocaleString()} <small>Lts</small>
          </span>
          {row.esDiferido && (
            <span className="badge" style={{ display: 'block', background: '#fff7ed', color: '#c2410c', border: '1px solid #fed7aa', fontSize: '10px', marginTop: '2px' }}>
              <i className="fa-solid fa-clock-rotate-left"></i> Diferido
            </span>
          )}
        </div>
      ),
    },
    {
      header: 'TIPO DE LECHE',
      accessorKey: 'tipoLeche',
      sortable: true,
      cell: (row) => {
        const esBufala = (row.tipoLeche || '').toUpperCase().includes('BUFAL');
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
            <span
              className="badge"
              style={{
                background: esBufala ? '#f3e8ff' : '#e0f2fe',
                color: esBufala ? '#7e22ce' : '#0369a1',
                border: `1px solid ${esBufala ? '#d8b4fe' : '#bae6fd'}`,
                fontWeight: 800,
                fontSize: '11px',
                padding: '2px 8px',
                borderRadius: '6px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                width: 'fit-content',
              }}
            >
              {esBufala ? '🐃 BÚFALA' : '🥛 VACA'}
            </span>
            {row.esAcida && (
              <span className="badge" style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', fontWeight: 800, fontSize: '10px', width: 'fit-content' }}>
                <i className="fa-solid fa-flask" style={{ marginRight: '3px' }}></i> ÁCIDA
              </span>
            )}
          </div>
        );
      },
    },
    {
      header: 'OBSERVACIÓN / DETALLE',
      accessorKey: 'observacion',
      cell: (row) => (
        <span style={{ fontSize: '12px', color: '#64748b' }}>
          {row.observacion || 'Sin observaciones'}
        </span>
      ),
    },
    {
      header: 'COMPROBANTE / FOTO',
      accessorKey: 'fotoComprobante',
      cell: (row) => {
        const rawFoto = String(row.fotoComprobante || row.FotoComprobante || row.foto || '').trim();
        const esMarcadorInvalido = !rawFoto || rawFoto.length <= 5 || rawFoto === '[EN_INDEXEDDB]';
        // Normalizar Base64 sin prefijo si viene puro (ej. /9j/ para JPEG o iVBOR para PNG)
        const foto = esMarcadorInvalido
          ? ''
          : rawFoto.startsWith('data:image/') || rawFoto.startsWith('http://') || rawFoto.startsWith('https://') || rawFoto.startsWith('/')
          ? rawFoto
          : rawFoto.startsWith('/9j/')
          ? `data:image/jpeg;base64,${rawFoto}`
          : rawFoto.startsWith('iVBOR')
          ? `data:image/png;base64,${rawFoto}`
          : '';
        if (foto) {
          return (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div
                onClick={() => verFotoComprobante(foto, row.fincaNombre, row.litros)}
                style={{
                  position: 'relative',
                  width: '38px',
                  height: '38px',
                  borderRadius: '8px',
                  overflow: 'hidden',
                  border: '1.5px solid #60a5fa',
                  cursor: 'pointer',
                  boxShadow: '0 2px 5px rgba(0,0,0,0.12)',
                  backgroundColor: '#0f172a',
                  flexShrink: 0,
                }}
                title="Click para ver comprobante en alta resolución"
              >
                <img
                  src={foto}
                  alt="Recibo"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  onError={(e) => {
                    const el = e.currentTarget;
                    el.style.display = 'none';
                    const parent = el.parentElement;
                    if (parent && !parent.querySelector('.foto-err-badge')) {
                      const span = document.createElement('span');
                      span.className = 'foto-err-badge';
                      span.textContent = '!';
                      span.title = 'Imagen corrupta o incompleta en BD';
                      span.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#fef2f2;color:#dc2626;font-weight:900;font-size:14px;';
                      parent.appendChild(span);
                    }
                  }}
                />
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    backgroundColor: 'rgba(0,0,0,0.25)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#ffffff',
                    fontSize: '11px',
                  }}
                >
                  <i className="fa-solid fa-magnifying-glass"></i>
                </div>
              </div>
              <button
                type="button"
                onClick={() => verFotoComprobante(foto, row.fincaNombre, row.litros)}
                className="btn btn-xs"
                style={{
                  background: '#eff6ff',
                  color: '#2563eb',
                  border: '1px solid #bfdbfe',
                  padding: '3px 8px',
                  fontSize: '11px',
                  fontWeight: 800,
                  borderRadius: '6px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  cursor: 'pointer',
                }}
              >
                <i className="fa-solid fa-eye"></i> Ver
              </button>
            </div>
          );
        }
        return (
          <span style={{ color: '#94a3b8', fontSize: '11.5px', fontStyle: 'italic', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <i className="fa-regular fa-image" style={{ opacity: 0.6 }}></i> Sin foto
          </span>
        );
      },
    },
    {
      header: 'ACCIONES',
      cell: (row) => {
        const puedeEditar = canEditRutas && (esAdminOSup || row.puedeModificar !== false);
        const esDiferido = Boolean(row.esDiferido);

        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap' }}>
            {puedeEditar && (
              <button
                type="button"
                onClick={() => abrirEditarDesdeHistorial(row)}
                className="btn btn-xs btn-outline"
                style={{
                  padding: '4px 8px',
                  fontSize: '11.5px',
                  borderColor: '#93c5fd',
                  color: '#2563eb',
                  background: '#eff6ff',
                  fontWeight: 800,
                  borderRadius: '6px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  cursor: 'pointer',
                }}
                title="Editar litros, tipo de leche u observación"
              >
                <i className="fa-solid fa-pen-to-square"></i> Editar
              </button>
            )}

            {esDiferido ? (
              puedeEditar && (
                <button
                  type="button"
                  onClick={() => handleRevertirDiferir(row)}
                  className="btn btn-xs btn-outline"
                  style={{
                    padding: '4px 8px',
                    fontSize: '11px',
                    borderColor: '#fca5a5',
                    color: '#dc2626',
                    background: '#fef2f2',
                    fontWeight: 800,
                    borderRadius: '6px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    cursor: 'pointer',
                  }}
                  title="Revertir diferimiento y reintegrar a la recolección original"
                >
                  <i className="fa-solid fa-rotate-left"></i> Revertir
                </button>
              )
            ) : (
              puedeEditar && row.litros > 0 && (
                <button
                  type="button"
                  onClick={() => handleAbrirDiferir(row)}
                  className="btn btn-xs btn-outline"
                  style={{
                    padding: '4px 8px',
                    fontSize: '11px',
                    borderColor: '#fdba74',
                    color: '#c2410c',
                    background: '#fff7ed',
                    fontWeight: 800,
                    borderRadius: '6px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    cursor: 'pointer',
                  }}
                  title="Diferir litros para la siguiente semana operativa"
                >
                  <i className="fa-solid fa-clock-rotate-left"></i> Diferir
                </button>
              )
            )}

            {canEditRutas && esAdminOSup && row.litros > 0 && (
              <button
                type="button"
                onClick={async () => {
                  const res = await Swal.fire({
                    title: '¿Limpiar información de recolección?',
                    html: `¿Deseas reiniciar los datos de recolección de <b>${row.fincaNombre || 'esta finca'}</b>?<br/><br/><div style="text-align: left; font-size: 13px; color: #cbd5e1; background: #1e293b; padding: 10px; border-radius: 8px;">
                      <p>✅ <b>La finca NO se eliminará</b> del ticket.</p>
                      <p>✅ Quedará marcada como <b>NO RECOGIDA (0 Litros)</b> para que el chofer pueda recolectarla.</p>
                      <p>⚠️ Se eliminarán los litros registrados (${row.litros} L), foto de comprobante y observaciones.</p>
                    </div>`,
                    icon: 'warning',
                    showCancelButton: true,
                    confirmButtonColor: '#2563eb',
                    cancelButtonColor: '#64748b',
                    confirmButtonText: '<i class="fa-solid fa-eraser"></i> Sí, Limpiar y Dejar Pendiente',
                    cancelButtonText: 'Cancelar',
                    background: '#0f172a',
                    color: '#ffffff',
                  });
                  if (res.isConfirmed) {
                    limpiarRecoleccionMutation.mutate({ rutaId: row.id, controlRutaId: row.controlRutaId });
                  }
                }}
                className="btn btn-xs btn-outline"
                style={{
                  padding: '4px 8px',
                  fontSize: '11px',
                  borderColor: '#93c5fd',
                  color: '#2563eb',
                  background: '#eff6ff',
                  fontWeight: 800,
                  borderRadius: '6px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  cursor: 'pointer',
                }}
                title="Limpiar litros y fotos (Marcar como NO RECOGIDA / PENDIENTE en el ticket)"
              >
                <i className="fa-solid fa-eraser"></i> Limpiar
              </button>
            )}

            {canDeleteRutas && (
              <button
                type="button"
                onClick={async () => {
                  const res = await Swal.fire({
                    title: '¿Eliminar Recolección?',
                    text: `Se eliminará el registro de ${row.litros} Lts de ${row.fincaNombre || 'la finca'}.`,
                    icon: 'warning',
                    showCancelButton: true,
                    confirmButtonColor: '#e11d48',
                    cancelButtonColor: '#64748b',
                    confirmButtonText: 'Sí, Eliminar',
                    cancelButtonText: 'Cancelar',
                    background: '#0f172a',
                    color: '#ffffff',
                  });
                  if (res.isConfirmed) {
                    eliminarRecoleccionMutation.mutate(row.id);
                  }
                }}
                className="btn btn-xs btn-outline"
                style={{
                  padding: '4px 8px',
                  fontSize: '11px',
                  color: '#e11d48',
                  borderColor: '#fecdd3',
                  background: '#fff1f2',
                  borderRadius: '6px',
                  cursor: 'pointer',
                }}
                title="Eliminar registro"
              >
                <i className="fa-solid fa-trash"></i>
              </button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      {/* ========================================================================= */}
      {/* ENCABEZADO LIMPIO (1 CTA PRINCIPAL + ACCESOS DISCRETOS)                   */}
      {/* ========================================================================= */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2 style={{ fontSize: '20px', fontWeight: 800, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ width: '34px', height: '34px', borderRadius: '9px', background: 'linear-gradient(135deg, #2563eb, #1d4ed8)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#ffffff', boxShadow: '0 3px 8px rgba(37,99,235,0.22)' }}>
              <i className="fa-solid fa-truck-moving" style={{ fontSize: '15px' }}></i>
            </span>
            Operación de Rutas en Vivo
          </h2>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          {hasPlanificacion && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => navigate('/logistica?tab=planificacion')}
              style={{ height: '36px', padding: '0 12px', fontSize: '12px', fontWeight: 700, borderRadius: '8px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              title="Ir a Planificación de Flota en Logística"
            >
              <i className="fa-solid fa-calendar-check text-blue-600"></i> Planificación <i className="fa-solid fa-arrow-up-right-from-square text-[10px] opacity-60"></i>
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => navigate('/viajes')}
            style={{ height: '36px', padding: '0 12px', fontSize: '12px', fontWeight: 700, borderRadius: '8px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            title="Auditar o editar tickets cerrados e historial de fincas en Control de Viajes"
          >
            <i className="fa-solid fa-clock-rotate-left text-slate-500"></i> Control de Viajes <i className="fa-solid fa-arrow-up-right-from-square text-[10px] opacity-60"></i>
          </button>

          {isSuperAdmin && (
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setMenuMasivoAbierto((v) => !v)}
                style={{ height: '36px', padding: '0 12px', fontSize: '12px', fontWeight: 700, borderRadius: '8px', display: 'inline-flex', alignItems: 'center', gap: '6px', borderColor: '#cbd5e1' }}
              >
                <i className="fa-solid fa-bolt text-indigo-600"></i> Carga Masiva <i className="fa-solid fa-chevron-down text-[10px]"></i>
              </button>
              {menuMasivoAbierto && (
                <div
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: '40px',
                    zIndex: 40,
                    minWidth: '230px',
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: '10px',
                    boxShadow: '0 10px 25px rgba(15,23,42,0.14)',
                    padding: '6px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMenuMasivoAbierto(false);
                      setModalExcelMasivo(true);
                      setFilasExcel([]);
                      setValidacionExcel(null);
                      setArchivoExcelNombre(null);
                      if (fileInputExcelRef.current) fileInputExcelRef.current.value = '';
                    }}
                    style={{ textAlign: 'left', padding: '8px 10px', borderRadius: '7px', border: 'none', background: 'transparent', fontSize: '12.5px', fontWeight: 700, color: '#065f46', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}
                  >
                    <i className="fa-solid fa-file-excel text-emerald-600"></i> Importar Excel (Tickets)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuMasivoAbierto(false);
                      abrirModalRutasMasivo();
                    }}
                    style={{ textAlign: 'left', padding: '8px 10px', borderRadius: '7px', border: 'none', background: 'transparent', fontSize: '12.5px', fontWeight: 700, color: '#1e3a8a', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}
                  >
                    <i className="fa-solid fa-camera text-indigo-600"></i> Carga Masiva / Escanear Foto
                  </button>
                </div>
              )}
            </div>
          )}

          {canCreateRutas && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={abrirModalIniciarViaje}
              style={{
                height: '36px',
                padding: '0 16px',
                fontWeight: 800,
                fontSize: '13px',
                borderRadius: '9px',
                background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
                border: 'none',
                color: '#ffffff',
                boxShadow: '0 4px 12px rgba(37,99,235,0.28)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                cursor: 'pointer',
              }}
            >
              <i className="fa-solid fa-plus"></i> Iniciar Viaje
            </button>
          )}
        </div>
      </div>

      {/* FRANJA EJECUTIVA COMPACTA DE 4 KPIS */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '10px' }}>
        <div className="content-card" style={{ padding: '10px 14px', borderLeft: '4px solid #2563eb', borderRadius: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <span style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', display: 'block' }}>Viajes del Día</span>
            <span style={{ fontSize: '20px', fontWeight: 900, color: '#0f172a' }}>{kpisFlota.totalViajes}</span>
          </div>
          <span className="badge" style={{ background: '#eff6ff', color: '#1d4ed8', fontWeight: 700, fontSize: '10.5px' }}>{fechaFiltro}</span>
        </div>

        <div className="content-card" style={{ padding: '10px 14px', borderLeft: '4px solid #10b981', borderRadius: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <span style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', display: 'block' }}>En Operación</span>
            <span style={{ fontSize: '20px', fontWeight: 900, color: '#059669' }}>{kpisFlota.activosEnRuta}</span>
          </div>
          <span className="badge" style={{ background: '#ecfdf5', color: '#047857', fontWeight: 700, fontSize: '10.5px' }}>Activos</span>
        </div>

        <div className="content-card" style={{ padding: '10px 14px', borderLeft: '4px solid #0284c7', borderRadius: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <span style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', display: 'block' }}>Recogido Campo</span>
            <span style={{ fontSize: '20px', fontWeight: 900, color: '#0284c7' }}>{kpisFlota.totalRecogido.toLocaleString()} L</span>
          </div>
          <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>{recolecciones.length} paradas</span>
        </div>

        <div className="content-card" style={{ padding: '10px 14px', borderLeft: '4px solid #9333ea', borderRadius: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <span style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', display: 'block' }}>Despachado</span>
            <span style={{ fontSize: '20px', fontWeight: 900, color: '#7e22ce' }}>{kpisFlota.totalDespachado.toLocaleString()} L</span>
          </div>
          <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>{despachos.length} desp.</span>
        </div>
      </div>

      {/* BARRA DE FECHA OPERATIVA Y SEMANA (SIN PESTAÑAS DUPLICADAS) */}
      <div
        className="content-card"
        style={{
          padding: '8px 14px',
          borderRadius: '10px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', width: '230px' }}>
            <i className="fa-solid fa-magnifying-glass" style={{ position: 'absolute', left: '10px', top: '10px', color: '#94a3b8', fontSize: '12px' }}></i>
            <input
              type="text"
              placeholder="Buscar chofer, camión, ticket..."
              value={busquedaTexto}
              onChange={(e) => setBusquedaTexto(e.target.value)}
              className="form-input"
              style={{ height: '32px', paddingLeft: '28px', fontSize: '12px', borderRadius: '7px' }}
            />
          </div>
        </div>

        {/* SELECTOR DE FECHA GLOBAL Y ESTADO DE SEMANA OPERATIVA (ALINEADO A LA DERECHA) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginLeft: 'auto' }}>
          {cicloFechaFiltro && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '5px 12px',
                borderRadius: '8px',
                fontSize: '11.5px',
                fontWeight: 800,
                background: esSemanaOperativa ? '#ecfdf5' : '#fff1f2',
                color: esSemanaOperativa ? '#065f46' : '#9f1239',
                border: `1px solid ${esSemanaOperativa ? '#a7f3d0' : '#fecdd3'}`,
              }}
              title={`Semana del ${cicloFechaFiltro.fechaInicio?.split('T')[0]} al ${cicloFechaFiltro.fechaFin?.split('T')[0]} - Estado: ${cicloFechaFiltro.estado}`}
            >
              <i className={`fa-solid ${esSemanaOperativa ? 'fa-calendar-check text-emerald-600' : 'fa-triangle-exclamation text-rose-600'}`}></i>
              <span>{cicloFechaFiltro.codigo || `Semana #${cicloFechaFiltro.id}`}</span>
              <span style={{ fontSize: '10px', textTransform: 'uppercase', opacity: 0.85 }}>({esSemanaOperativa ? 'Operativa' : cicloFechaFiltro.estado})</span>
            </span>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: '#ffffff', padding: '6px 14px', borderRadius: '10px', border: '1.5px solid #cbd5e1', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
            <label style={{ fontSize: '12px', fontWeight: 700, color: '#475569', margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
              <i className="fa-regular fa-calendar-days" style={{ color: '#2563eb' }}></i>
              Fecha Operativa:
            </label>
            <input
              type="date"
              value={fechaFiltro}
              onChange={(e) => setFechaFiltro(e.target.value)}
              className="form-input"
              style={{ height: '30px', fontSize: '13px', width: '140px', border: 'none', fontWeight: 800, color: '#0f172a', background: 'transparent' }}
            />
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* VISTA 1: PLANIFICACIÓN DIARIA DE FLOTA (UNIFICACIÓN 15 DÍAS)              */}
      {/* ========================================================================= */}
      {modoVista === 'planificacion' && (
        <div style={{ marginBottom: '24px' }}>
          <PlanificacionRutasChoferesPage
            fechaInicial={fechaFiltro}
            onFechaChange={(f) => setFechaFiltro(f)}
            onVerTicket={(ticketId, fecha) => {
              setFechaFiltro(fecha);
              setBusquedaTexto(String(ticketId));
              setModoVista('viajes');
            }}
            esIntegrado={true}
          />
        </div>
      )}

      {/* ========================================================================= */}
      {/* VISTA 2: CONTROL DE RUTAS & CAMIONES (FUSIÓN MIS TICKETS + CAMIONES RUTA) */}
      {/* ========================================================================= */}
      {modoVista === 'viajes' && (
        <div style={{ marginBottom: '24px' }}>
          {/* BARRA DE FILTROS SUPERIOR */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
            {/* Píldoras de Filtro por Origen: TODOS | Rutas / Fincas | Receptorías / Salidas */}
            <div style={{ display: 'flex', gap: '6px', background: '#e2e8f0', padding: '3px', borderRadius: '8px' }}>
              <button
                type="button"
                onClick={() => setFiltroOrigenTicket('todos')}
                style={{
                  border: 'none',
                  padding: '5px 14px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: filtroOrigenTicket === 'todos' ? '#ffffff' : 'transparent',
                  color: filtroOrigenTicket === 'todos' ? '#0f172a' : '#64748b',
                  boxShadow: filtroOrigenTicket === 'todos' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none',
                }}
              >
                Todos ({contarTabs.todos})
              </button>
              <button
                type="button"
                onClick={() => setFiltroOrigenTicket('RUTA')}
                style={{
                  border: 'none',
                  padding: '5px 14px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: filtroOrigenTicket === 'RUTA' ? '#ffffff' : 'transparent',
                  color: filtroOrigenTicket === 'RUTA' ? '#0369a1' : '#64748b',
                  boxShadow: filtroOrigenTicket === 'RUTA' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className="fa-solid fa-route" style={{ color: '#0284c7' }}></i>
                Rutas / Fincas ({contarTabs.rutas})
              </button>
              <button
                type="button"
                onClick={() => setFiltroOrigenTicket('RECEPTORIA')}
                style={{
                  border: 'none',
                  padding: '5px 14px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: filtroOrigenTicket === 'RECEPTORIA' ? '#ffffff' : 'transparent',
                  color: filtroOrigenTicket === 'RECEPTORIA' ? '#7e22ce' : '#64748b',
                  boxShadow: filtroOrigenTicket === 'RECEPTORIA' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className="fa-solid fa-building-wheat" style={{ color: '#9333ea' }}></i>
                Receptoría ({contarTabs.receptoria})
              </button>
              <button
                type="button"
                onClick={() => setFiltroOrigenTicket('SALIDAS')}
                style={{
                  border: 'none',
                  padding: '5px 14px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: filtroOrigenTicket === 'SALIDAS' ? '#ffffff' : 'transparent',
                  color: filtroOrigenTicket === 'SALIDAS' ? '#dc2626' : '#64748b',
                  boxShadow: filtroOrigenTicket === 'SALIDAS' ? '0 1px 3px rgba(0,0,0,0.06)' : 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className="fa-solid fa-truck-arrow-right" style={{ color: '#dc2626' }}></i>
                Salidas ({contarTabs.salidas})
              </button>
            </div>

            {/* Resumen rápido Activos vs Finalizados */}
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#059669', background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '4px 10px', borderRadius: '7px' }}>
                <i className="fa-solid fa-circle-play mr-1"></i>
                En Operación: {ticketsCombinados.filter((it: any) => {
                  const esR = it._tipoTicket === 'RUTA';
                  return !(it.estado === 'FINALIZADO' || it.estado === 'CERRADO' || it.estado === 'CUADRADO' || it.estado === 'ENTREGADO' || it.estado === 'AUDITADO' || it.estadoProceso === 'CERRADO' || it.estadoProceso === 'FINALIZADO' || it.procesoActualId === 4 || (!esR && it.esConfirmado));
                }).length}
              </span>
            </div>
          </div>

          {/* ESTILOS PARA VISTA TABULAR DE TARJETAS DE TICKETS */}
          <style>{`
            @keyframes ticketGlowFlash {
              0% {
                box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.85);
                border-color: #10b981;
                background-color: #f0fdf4;
              }
              50% {
                box-shadow: 0 0 25px 8px rgba(16, 185, 129, 0.5);
                border-color: #059669;
                background-color: #dcfce7;
              }
              100% {
                box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.85);
                border-color: #10b981;
                background-color: #f0fdf4;
              }
            }
            .ticket-card-titilando {
              animation: ticketGlowFlash 1.2s infinite ease-in-out !important;
              border: 2.5px solid #10b981 !important;
            }
            .ticket-table-card {
              background: #ffffff;
              border: 1.5px solid #e2e8f0;
              border-radius: 12px;
              box-shadow: 0 1px 4px rgba(0, 0, 0, 0.04);
              transition: all 0.2s ease;
              overflow: hidden;
              margin-bottom: 12px;
            }
            .ticket-table-card:hover {
              box-shadow: 0 4px 14px rgba(0, 0, 0, 0.07);
              border-color: #cbd5e1;
            }
          `}</style>

          {/* GRID / TABLA DE TICKETS: ACTIVOS ARRIBA + FINALIZADOS EN ACORDEÓN COMPACTO ABAJO */}
          {(() => {
            const esTicketFinalizadoFn = (it: any) => {
              const esR = it._tipoTicket === 'RUTA';
              return (
                it.estado === 'FINALIZADO' ||
                it.estado === 'CERRADO' ||
                it.estado === 'CUADRADO' ||
                it.estado === 'ENTREGADO' ||
                it.estado === 'AUDITADO' ||
                it.estadoProceso === 'CERRADO' ||
                it.estadoProceso === 'FINALIZADO' ||
                it.procesoActualId === 4 ||
                (!esR && it.esConfirmado)
              );
            };
            const ticketsActivosLista = ticketsCombinados.filter((it: any) => !esTicketFinalizadoFn(it));
            const ticketsFinalizadosLista = ticketsCombinados.filter((it: any) => esTicketFinalizadoFn(it));

            return (
              <>
          {ticketsActivosLista.length === 0 ? (
            <div className="content-card" style={{ padding: '32px 20px', textAlign: 'center', color: '#94a3b8' }}>
              <i className="fa-solid fa-truck-moving" style={{ fontSize: '32px', color: '#0284c7', marginBottom: '10px', display: 'block' }}></i>
              <h4 style={{ color: '#1e293b', fontSize: '15px', margin: '0 0 6px 0', fontWeight: 700 }}>
                {ticketsFinalizadosLista.length > 0
                  ? `Todos los viajes del ${fechaFiltro} están finalizados`
                  : `No hay viajes en operación para esta fecha (${fechaFiltro})`}
              </h4>
              <p style={{ color: '#64748b', fontSize: '12.5px', margin: '0 0 14px 0' }}>
                {ticketsFinalizadosLista.length > 0
                  ? 'Puedes consultarlos en el bloque colapsable de Finalizados abajo o auditarlos en Control de Viajes.'
                  : 'Inicia un nuevo viaje de recolección para comenzar a registrar cargas en fincas.'}
              </p>
              {canCreateRutas && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={abrirModalIniciarViaje}
                  style={{
                    fontWeight: 700,
                    background: 'linear-gradient(135deg, #10b981, #059669)',
                    border: 'none',
                    padding: '8px 18px',
                    borderRadius: '8px',
                  }}
                >
                  <i className="fa-solid fa-plus-circle"></i> Iniciar Nuevo Viaje / Ticket
                </button>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {ticketsActivosLista.map((item: any) => {
                const esRuta = item._tipoTicket === 'RUTA';
                const esFinalizado =
                  item.estado === 'FINALIZADO' ||
                  item.estado === 'CERRADO' ||
                  item.estado === 'CUADRADO' ||
                  item.estado === 'ENTREGADO' ||
                  item.estado === 'AUDITADO' ||
                  item.estadoProceso === 'CERRADO' ||
                  item.estadoProceso === 'FINALIZADO' ||
                  item.procesoActualId === 4 ||
                  (!esRuta && item.esConfirmado);

                const esAbierto = !esFinalizado && (item.estado === 'ABIERTO' || item.procesoActualId === 1);
                const esMiTicket = item.usuarioId === user?.id || item.conductorId === user?.id || (item as any).choferId === user?.id;
                const tieneRutaLogistica = Boolean((item.rutaLogisticaId && item.rutaLogisticaId > 0) || item.rutasLogisticasNombres || item.rutaLogisticaNombre || item.rutaNombre);
                // Aislamiento estricto por ControlRutaId: nunca mezclar fincas del ticket anterior del mismo chofer
                const planCorrespondiente = planificaciones.find(
                  (p) => Number(p.controlRutaId) === Number(item.id)
                );

                const fincasTicketRaw = esRuta
                  ? (Array.isArray(fincasTicketsMap[item.id])
                      ? fincasTicketsMap[item.id]
                      : recolecciones.filter((r) => r.controlRutaId != null && Number(r.controlRutaId) === Number(item.id)))
                  : [];

                // Fincas pendientes asignadas al ticket desde Planificación o desde sus Rutas Logísticas (sin crear filas 0L en BD)
                const fincasPendientesPlan: any[] = [];
                if (esRuta && !esFinalizado) {
                  const idsYaEnTicket = new Set(
                    fincasTicketRaw.map((r: any) => Number(r.fincaId || r.FincaId || 0)).filter((x: number) => x > 0)
                  );
                  const parsedRutasTicket = (() => {
                    const obs = String(item.observacion || '');
                    const match = obs.match(/\[RUTAS:([^\]]+)\]/);
                    if (match) {
                      return match[1].split(',').map((idStr: string) => Number(idStr.trim())).filter((x: number) => x > 0);
                    }
                    return item.rutaLogisticaId && Number(item.rutaLogisticaId) > 0 ? [Number(item.rutaLogisticaId)] : [];
                  })();

                  if (planCorrespondiente && Array.isArray(planCorrespondiente.listaFincasIds) && planCorrespondiente.listaFincasIds.length > 0) {
                    for (const fIdPlan of planCorrespondiente.listaFincasIds) {
                      const fid = Number(fIdPlan);
                      if (fid > 0 && !idsYaEnTicket.has(fid)) {
                        idsYaEnTicket.add(fid);
                        const fObj = fincas.find((fx) => Number(fx.id) === fid);
                        fincasPendientesPlan.push({
                          id: -fid,
                          fincaId: fid,
                          fincaNombre: fObj?.nombre || `Finca #${fid}`,
                          propietarioNombre: fObj?.propietario || fObj?.propietarioNombre || 'Productor',
                          tipoLeche: fObj?.tipoLeche || 'VACA',
                          litros: 0,
                          _esPendientePlan: true,
                        });
                      }
                    }
                  } else if (parsedRutasTicket.length > 0) {
                    const rutasSetTicket = new Set(parsedRutasTicket);
                    const idsRutasFincasTicket = new Set<number>();
                    for (const rl of rutasLogistica) {
                      if (!rutasSetTicket.has(Number(rl.id))) continue;
                      const fincasArr = (rl as any).fincas || (rl as any).fincasAsignadas || [];
                      if (Array.isArray(fincasArr)) {
                        for (const it of fincasArr) {
                          const fid = typeof it === 'number' ? it : Number(it?.id ?? it?.fincaId ?? it?.FincaId ?? 0);
                          if (fid > 0) idsRutasFincasTicket.add(fid);
                        }
                      }
                    }
                    for (const fObj of fincas) {
                      if (fObj.activo === false) continue;
                      const fid = Number(fObj.id);
                      const pertenece = rutasSetTicket.has(Number(fObj.rutaId || 0)) || idsRutasFincasTicket.has(fid);
                      if (pertenece && !idsYaEnTicket.has(fid)) {
                        idsYaEnTicket.add(fid);
                        fincasPendientesPlan.push({
                          id: -fid,
                          fincaId: fid,
                          fincaNombre: fObj.nombre || `Finca #${fid}`,
                          propietarioNombre: fObj.propietario || fObj.propietarioNombre || 'Productor',
                          tipoLeche: fObj.tipoLeche || 'VACA',
                          litros: 0,
                          _esPendientePlan: true,
                        });
                      }
                    }
                  }
                }

                const fincasTicket = [...fincasTicketRaw, ...fincasPendientesPlan].sort((a: any, b: any) => {
                  const ltsA = Number(a.litros ?? a.Litros ?? 0);
                  const ltsB = Number(b.litros ?? b.Litros ?? 0);
                  const recA = ltsA > 0;
                  const recB = ltsB > 0;
                  if (recA && !recB) return -1;
                  if (!recA && recB) return 1;
                  if (recA && recB) {
                    const timeA = getTimestampParada(a);
                    const timeB = getTimestampParada(b);
                    if (timeA !== timeB) return timeA - timeB; // Cronológico ascendente: Parada 1 queda de 1ra, Parada 2 de 2da
                    return (Number(a.id) || 0) - (Number(b.id) || 0);
                  }
                  const nomA = a.fincaNombre || a.FincaNombre || a.finca || '';
                  const nomB = b.fincaNombre || b.FincaNombre || b.finca || '';
                  return nomA.localeCompare(nomB);
                });

                const cantParadasRegistradas = fincasTicketRaw.filter((f: any) => Number(f.litros ?? f.Litros ?? 0) > 0).length;
                const cantParadas = cantParadasRegistradas > 0 ? cantParadasRegistradas : (item.totalFincas || 0);
                const sumFincasLts = fincasTicketRaw.reduce((acc, f: any) => acc + Number(f.litros ?? f.Litros ?? 0), 0);
                const ltsRecolectados = fincasTicketRaw.length > 0
                  ? sumFincasLts
                  : (esRuta && cantParadas === 0 && !esFinalizado ? 0 : (item._litrosRecogidos > 0 ? item._litrosRecogidos : sumFincasLts));
                const ltsEntregados = item._litrosEntregados || 0;
                const mermaLitros = ltsRecolectados > 0 && ltsEntregados > 0 ? (ltsRecolectados - ltsEntregados) : 0;
                const estaExpandido = Boolean(fincasExpandidas[item.id]);

                const estaEnReceptoriaOCompania = esRuta && !esFinalizado && (
                  (item.procesoActualId != null && item.procesoActualId >= 2) ||
                  ltsEntregados > 0 ||
                  (item.litrosEntregadosCompania != null && Number(item.litrosEntregadosCompania) > 0) ||
                  (item.totalLitrosReceptoria != null && Number(item.totalLitrosReceptoria) > 0) ||
                  item.estado === 'EN_RECEPTORIA' ||
                  item.estado === 'RECEPCIONADO' ||
                  item.estado === 'CAMINO A COMPAÑIA' ||
                  item.estado === 'POR VERIFICACIÓN' ||
                  item.estado === 'PENDIENTE'
                );
                const esAbiertoReal = !esFinalizado && !estaEnReceptoriaOCompania && (item.estado === 'ABIERTO' || item.procesoActualId === 1 || item.procesoActualId == null);
                const puedeEditarTicket = (canCreateRutas || canEditRutas) && (esAdminOSup || esMiTicket) && esAbiertoReal;

                const camionMatch = camiones.find((c) => c.id === item.camionId || c.placa === item.camionPlaca);
                const capacidadCisterna = camionMatch?.capacidadLitros || item.capacidadCamionLitros || 10000;
                const porcentajeCisterna = Math.min(100, Math.round((ltsRecolectados / capacidadCisterna) * 100));

                const placaTexto = camionMatch
                  ? `${camionMatch.placa} - ${camionMatch.marca || 'Cisterna'}`
                  : item.camionPlaca || (item.camionId ? `Cisterna #${item.camionId}` : 'Cisterna en Turno');

                const fechaTicketItem = (item.fecha || '').split('T')[0];
                const esDeHoyItem = Boolean(fechaTicketItem && fechaTicketItem === hoyStr);
                const tiempoFinTitilar = ticketsTitilando[item.id] || 0;
                const esTicketTitilando = !esFinalizado && esDeHoyItem && tiempoFinTitilar > nowTick;

                return (
                  <div
                    key={`${item._tipoTicket}_${item.id}`}
                    className={`ticket-table-card ${esTicketTitilando ? 'ticket-card-titilando' : ''}`}
                    style={{
                      borderLeft: `5px solid ${esTicketTitilando ? '#10b981' : item._origenColor}`,
                    }}
                  >
                    {/* 1. CABECERA LIMPIA Y UNIFICADA (TICKET, CONDUCTOR, CAMIÓN, ESTADO) */}
                    <div
                      style={{
                        padding: '11px 18px',
                        background: '#f8fafc',
                        borderBottom: '1px solid #e2e8f0',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '10px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '15px', fontWeight: 800, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <i className="fa-solid fa-ticket" style={{ color: item._origenColor }}></i>
                          Ticket #{item.codigoTicket || item.id}
                        </span>

                        <span style={{ color: '#cbd5e1', fontWeight: 700 }}>•</span>

                        <span style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <i className="fa-solid fa-user-tie" style={{ color: item._origenColor }}></i>
                          {item._conductor}
                        </span>

                        <span style={{ color: '#cbd5e1', fontWeight: 700 }}>•</span>

                        <span style={{ fontSize: '12.5px', color: '#475569', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '5px' }}>
                          <i className="fa-solid fa-truck" style={{ color: '#64748b' }}></i>
                          <span>{placaTexto}</span>
                        </span>

                        {esTicketTitilando && (
                          <span
                            className="badge"
                            style={{
                              background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                              color: '#ffffff',
                              fontWeight: 800,
                              fontSize: '10px',
                              padding: '2px 7px',
                              borderRadius: '6px',
                              boxShadow: '0 2px 6px rgba(16, 185, 129, 0.4)',
                              animation: 'pulse 0.9s infinite ease-in-out',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <i className="fa-solid fa-bolt"></i> ¡NUEVA FINCA!
                          </span>
                        )}

                        {planCorrespondiente && (
                          <span
                            className="badge"
                            style={{
                              background: '#eff6ff',
                              color: '#1d4ed8',
                              border: '1px solid #bfdbfe',
                              fontWeight: 800,
                              fontSize: '10px',
                              padding: '2px 7px',
                              borderRadius: '6px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                            title="Ruta enlazada desde Planificación de Flota"
                          >
                            <i className="fa-solid fa-clipboard-check text-blue-600"></i> PLANIFICADA
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span
                          className="badge"
                          style={{
                            background: item._origenBg,
                            color: item._origenColor,
                            border: `1px solid ${item._origenBorder}`,
                            fontWeight: 800,
                            fontSize: '11px',
                            padding: '3px 9px',
                            borderRadius: '6px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <i className={`fa-solid ${item._origenIcon}`}></i>
                          {item._origenBadge}
                        </span>

                        {puedeEditarTicket && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleEliminarTicket(item);
                            }}
                            className="btn btn-xs"
                            style={{
                              background: '#fef2f2',
                              color: '#dc2626',
                              border: '1px solid #fecaca',
                              borderRadius: '6px',
                              padding: '3px 8px',
                              fontSize: '11px',
                              cursor: 'pointer',
                            }}
                            title="Eliminar este ticket"
                          >
                            <i className="fa-solid fa-trash-can"></i>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* 2. CUERPO MODULAR (2 PANELES EQUILIBRADOS: CARGA Y PARADAS) */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
                        gap: '14px',
                        padding: '14px 18px',
                        alignItems: 'stretch',
                      }}
                    >

                      {/* PANEL 1: CARGA Y CISTERNA (UNIFICADO) */}
                      <div
                        style={{
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderRadius: '10px',
                          padding: '12px 14px',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          gap: '8px',
                        }}
                      >
                        {/* Selector de Ruta si aplica */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                          <span style={{ fontSize: '11px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                            <i className="fa-solid fa-route" style={{ color: '#0284c7', marginRight: '5px' }}></i>
                            Ruta Logística
                          </span>

                          {esRuta ? (
                            estaEnReceptoriaOCompania ? (
                              <span
                                className="badge"
                                style={{
                                  background: '#ffffff',
                                  color: '#64748b',
                                  border: '1px solid #cbd5e1',
                                  fontWeight: 700,
                                  fontSize: '11px',
                                  padding: '3px 8px',
                                  borderRadius: '6px',
                                }}
                              >
                                <i className="fa-solid fa-lock mr-1 text-slate-400"></i>
                                {tieneRutaLogistica ? (item.rutasLogisticasNombres || item.rutaLogisticaNombre || item.rutaNombre) : 'LIBRE'}
                              </span>
                            ) : tieneRutaLogistica ? (
                              <button
                                type="button"
                                onClick={() => abrirModalAsignarRutas(item)}
                                className="badge"
                                style={{
                                  background: '#faf5ff',
                                  color: '#7e22ce',
                                  border: '1px solid #d8b4fe',
                                  fontWeight: 700,
                                  fontSize: '11px',
                                  padding: '3px 8px',
                                  borderRadius: '6px',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                }}
                                title="Clic para cambiar rutas"
                              >
                                {item.rutasLogisticasNombres || item.rutaLogisticaNombre || item.rutaNombre}
                                <i className="fa-solid fa-pen-to-square" style={{ fontSize: '10px', color: '#a855f7' }}></i>
                              </button>
                            ) : (
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                <span
                                  className="badge"
                                  style={{
                                    background: '#f1f5f9',
                                    color: '#334155',
                                    border: '1px solid #cbd5e1',
                                    fontWeight: 800,
                                    fontSize: '11px',
                                    padding: '3px 8px',
                                    borderRadius: '6px',
                                  }}
                                >
                                  LIBRE
                                </span>
                                <button
                                  type="button"
                                  onClick={() => abrirModalAsignarRutas(item)}
                                  className="badge"
                                  style={{
                                    background: '#ffffff',
                                    color: '#2563eb',
                                    border: '1px dashed #93c5fd',
                                    fontWeight: 700,
                                    fontSize: '11px',
                                    padding: '3px 8px',
                                    borderRadius: '6px',
                                    cursor: 'pointer',
                                  }}
                                >
                                  <i className="fa-solid fa-plus mr-1"></i> Asignar Ruta
                                </button>
                              </div>
                            )
                          ) : (
                            <span style={{ fontSize: '11px', color: '#7e22ce', fontWeight: 700 }}>
                              {item.nombreCompania || 'Planta Externa'}
                            </span>
                          )}
                        </div>

                        {/* Métrica Unificada de Carga en Cisterna */}
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '3px' }}>
                            <span style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                              {esRuta ? 'Leche en Camión:' : 'Litros Despachados:'}
                            </span>
                            <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px' }}>
                              <strong style={{ fontFamily: 'monospace', fontSize: '18px', color: porcentajeCisterna >= 100 ? '#dc2626' : '#0284c7', fontWeight: 900 }}>
                                {ltsRecolectados.toLocaleString('es-VE')} L
                              </strong>
                              <span style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>
                                / {capacidadCisterna.toLocaleString()} L
                              </span>
                            </div>
                          </div>

                          {/* Barra de Llenado con Porcentaje */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                            <div style={{ flex: 1, height: '7px', background: '#e2e8f0', borderRadius: '4px', overflow: 'hidden' }}>
                              <div
                                style={{
                                  width: `${porcentajeCisterna}%`,
                                  height: '100%',
                                  background: porcentajeCisterna >= 100 ? '#ef4444' : (porcentajeCisterna >= 80 ? '#f59e0b' : '#0284c7'),
                                  borderRadius: '4px',
                                  transition: 'width 0.3s ease',
                                }}
                              ></div>
                            </div>
                            <span style={{ fontSize: '11px', fontWeight: 800, color: porcentajeCisterna >= 100 ? '#dc2626' : '#64748b' }}>
                              {porcentajeCisterna}%
                            </span>
                          </div>
                        </div>

                        {/* Entregas y Merma (si ya se descargó) */}
                        {ltsEntregados > 0 && (
                          <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '6px', padding: '5px 8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px' }}>
                            <span style={{ color: '#15803d', fontWeight: 700 }}>
                              <i className="fa-solid fa-circle-check mr-1"></i> Recibidos: <strong>{ltsEntregados.toLocaleString('es-VE')} L</strong>
                            </span>
                            {mermaLitros > 0 && (
                              <span style={{ color: '#b91c1c', fontWeight: 800 }}>
                                Merma: -{mermaLitros.toLocaleString('es-VE')} L
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* PANEL 2: RECORRIDO Y GESTIÓN DE PARADAS */}
                      <div
                        style={{
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderRadius: '10px',
                          padding: '12px 14px',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          gap: '8px',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                          <span style={{ fontSize: '11px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                            <i className="fa-solid fa-list-check" style={{ color: '#0284c7', marginRight: '5px' }}></i>
                            Paradas en Recorrido
                          </span>
                          <span style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                            {cantParadas} {cantParadas === 1 ? 'parada registrada' : 'paradas registradas'}
                          </span>
                        </div>

                        {/* Botonera de Paradas */}
                        {esRuta && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                            <button
                              type="button"
                              onClick={() => abrirTimelapse(item)}
                              className="btn btn-sm"
                              style={{
                                background: '#eff6ff',
                                color: '#1d4ed8',
                                border: '1px solid #bfdbfe',
                                fontWeight: 700,
                                fontSize: '11.5px',
                                padding: '6px 10px',
                                borderRadius: '6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                cursor: 'pointer',
                              }}
                              title="Ver Timelapse & Recorrido de Paradas"
                            >
                              <i className="fa-solid fa-timeline" style={{ color: '#2563eb' }}></i>
                              Timelapse ({cantParadas})
                            </button>

                            {puedeEditarTicket && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setViajeActivo(item);
                                  setFormFinca({ fincaId: 0, litros: '', tipoLeche: 'VACA', esAcida: false, esDiferido: false, litrosDiferir: '', fechaDiferido: '', cicloDestinoId: 0, fecha: '', observacion: '', fotoComprobante: '', fotosEvidencia: [] });
                                  setModalRegistroFinca(true);
                                }}
                                className="btn btn-sm"
                                style={{
                                  background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                                  color: '#ffffff',
                                  border: 'none',
                                  fontWeight: 800,
                                  fontSize: '11.5px',
                                  padding: '6px 10px',
                                  borderRadius: '6px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  cursor: 'pointer',
                                  whiteSpace: 'nowrap',
                                }}
                                title="Añadir parada a este ticket"
                              >
                                <i className="fa-solid fa-plus"></i> Fincas
                              </button>
                            )}

                            {esRuta && !esFinalizado && !estaEnReceptoriaOCompania && esAdminOSup && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  abrirModalModificarFincasTicket(item);
                                }}
                                className="btn btn-sm"
                                style={{
                                  background: '#faf5ff',
                                  color: '#7e22ce',
                                  border: '1px solid #d8b4fe',
                                  fontWeight: 700,
                                  fontSize: '11.5px',
                                  padding: '6px 9px',
                                  borderRadius: '6px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  cursor: 'pointer',
                                }}
                                title="Modificar asignación de fincas de esta ruta"
                              >
                                <i className="fa-solid fa-pen-to-square"></i> Plan Fincas
                              </button>
                            )}

                            {fincasTicket.length > 0 && (
                              <button
                                type="button"
                                onClick={() => toggleAcordeonFincas(item.id)}
                                className="btn btn-sm"
                                style={{
                                  background: estaExpandido ? '#e2e8f0' : '#ffffff',
                                  color: '#334155',
                                  border: '1px solid #cbd5e1',
                                  padding: '6px 10px',
                                  borderRadius: '6px',
                                  fontSize: '11.5px',
                                  fontWeight: 700,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  cursor: 'pointer',
                                  marginLeft: 'auto',
                                }}
                                title={estaExpandido ? 'Ocultar listado de paradas' : 'Ver listado detallado de paradas'}
                              >
                                <i className={`fa-solid fa-chevron-${estaExpandido ? 'up' : 'down'}`} style={{ fontSize: '10px' }}></i>
                                {estaExpandido ? 'Ocultar Paradas' : 'Ver Paradas'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 3. BARRA INFERIOR DE ACCIONES OPERATIVAS (DESTINO & DESPACHO) */}
                    <div
                      style={{
                        padding: '10px 18px',
                        background: '#fafbfc',
                        borderTop: '1px solid #f1f5f9',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '10px',
                      }}
                    >
                      <div style={{ fontSize: '11px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <i className="fa-solid fa-paper-plane" style={{ color: '#0284c7' }}></i>
                        Destino & Despacho:
                      </div>

                      {esRuta && !esFinalizado ? (
                        estaEnReceptoriaOCompania ? (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span
                              className="badge"
                              style={{
                                background: '#faf5ff',
                                color: '#7e22ce',
                                border: '1.5px solid #d8b4fe',
                                fontWeight: 800,
                                fontSize: '11.5px',
                                padding: '6px 14px',
                                borderRadius: '7px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                boxShadow: '0 1px 3px rgba(147, 51, 234, 0.12)',
                              }}
                            >
                              <i className="fa-solid fa-building-circle-check"></i> EN RECEPTORÍA (EN VERIFICACIÓN)
                            </span>
                            {canAccessReceptoria && (
                              <button
                                type="button"
                                onClick={() => irAReceptoriaConFecha(item)}
                                className="btn btn-sm"
                                style={{
                                  background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                                  color: '#ffffff',
                                  border: 'none',
                                  fontWeight: 800,
                                  fontSize: '11.5px',
                                  padding: '6px 12px',
                                  borderRadius: '7px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  cursor: 'pointer',
                                  boxShadow: '0 2px 6px rgba(37, 99, 235, 0.25)',
                                }}
                                title={`Abrir Receptoría en la fecha ${formatearFechaCortaDMY(extraerFechaYmdTicket(item))}`}
                              >
                                <i className="fa-solid fa-arrow-up-right-from-square"></i>
                                Ir a Receptoría ({formatearFechaCortaDMY(extraerFechaYmdTicket(item))})
                              </button>
                            )}
                          </div>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              onClick={() => handleAbrirReceptoria(item)}
                              className="btn btn-sm"
                              style={{
                                background: '#eff6ff',
                                color: '#1d4ed8',
                                border: '1.5px solid #bfdbfe',
                                fontWeight: 700,
                                fontSize: '12px',
                                padding: '7px 14px',
                                borderRadius: '7px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                boxShadow: '0 1px 3px rgba(29,78,216,0.1)',
                                cursor: 'pointer',
                              }}
                              title="Enviar carga de la cisterna a Receptoría / Planta Principal"
                            >
                              <i className="fa-solid fa-truck-ramp-box"></i> Enviar a Receptoría
                            </button>

                            <button
                              type="button"
                              onClick={() => handleAbrirCompania(item)}
                              className="btn btn-sm"
                              style={{
                                background: '#faf5ff',
                                color: '#7e22ce',
                                border: '1.5px solid #e9d5ff',
                                fontWeight: 700,
                                fontSize: '12px',
                                padding: '7px 14px',
                                borderRadius: '7px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                boxShadow: '0 1px 3px rgba(126,34,206,0.1)',
                                cursor: 'pointer',
                              }}
                              title="Despachar a Compañías externas"
                            >
                              <i className="fa-solid fa-building"></i> Despachar a Compañía
                            </button>

                            <button
                              type="button"
                              onClick={() => handleAbrirTraspaso(item)}
                              className="btn btn-sm"
                              style={{
                                background: '#f0fdfa',
                                color: '#0f766e',
                                border: '1.5px solid #99f6e4',
                                fontWeight: 700,
                                fontSize: '12px',
                                padding: '7px 14px',
                                borderRadius: '7px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                boxShadow: '0 1px 3px rgba(15,118,110,0.1)',
                                cursor: 'pointer',
                              }}
                              title="Traspasar leche a otro chofer"
                            >
                              <i className="fa-solid fa-right-left"></i> Traspaso de Leche
                            </button>
                          </div>
                        )
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          {item.fotoReciboUrl && (
                            <button
                              type="button"
                              onClick={() => setFotoReciboModal(item.fotoReciboUrl)}
                              style={{
                                padding: '5px 10px',
                                borderRadius: '6px',
                                border: '1px solid #86efac',
                                background: '#f0fdf4',
                                color: '#15803d',
                                fontSize: '11px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                              }}
                              title="Ver imagen del recibo de entrega"
                            >
                              <i className="fa-solid fa-image"></i> Ver Foto
                            </button>
                          )}
                          {!esRuta && !item.esConfirmado && item.estado !== 'FINALIZADO' ? (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setSalidaValidarModal({
                                    item,
                                    litros: String(Math.round(Number(item._litrosRecogidos || 0))),
                                    obs: '',
                                    foto: item.fotoReciboUrl || '',
                                  })
                                }
                                style={{
                                  padding: '5px 12px',
                                  borderRadius: '6px',
                                  border: 'none',
                                  background: 'linear-gradient(135deg, #059669, #10b981)',
                                  color: '#ffffff',
                                  fontSize: '11px',
                                  fontWeight: 800,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  boxShadow: '0 2px 6px rgba(5, 150, 105, 0.25)',
                                }}
                                title="Confirmar entrega en planta y adjuntar foto del recibo"
                              >
                                <i className="fa-solid fa-camera"></i> Validar Entrega / Foto
                              </button>
                              <span
                                className="badge"
                                style={{
                                  background: '#fef3c7',
                                  color: '#b45309',
                                  border: '1px solid #fde68a',
                                  fontWeight: 800,
                                  fontSize: '11px',
                                  padding: '5px 12px',
                                  borderRadius: '6px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                }}
                              >
                                <i className="fa-solid fa-clock-rotate-left"></i> RECEPCIONADO
                              </span>
                            </>
                          ) : (
                            <span
                              className="badge"
                              style={{
                                background: '#ecfdf5',
                                color: '#047857',
                                border: '1px solid #a7f3d0',
                                fontWeight: 800,
                                fontSize: '11px',
                                padding: '5px 12px',
                                borderRadius: '6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                              }}
                            >
                              <i className="fa-solid fa-circle-check"></i> FINALIZADO
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* ACORDEÓN / DESPLEGABLE DE PARADAS EXPANDIDAS */}
                    {esRuta && estaExpandido && (() => {
                      const filtroTicket = (filtroParadasTicket[item.id] || '').toLowerCase().trim();
                      const paradasFiltradas = fincasTicket.filter((f: any) => {
                        if (!filtroTicket) return true;
                        const fNombre = String(f.fincaNombre || f.FincaNombre || f.finca || '').toLowerCase();
                        const fProp = String(f.propietarioNombre || f.propietario || f.Propietario || '').toLowerCase();
                        return fNombre.includes(filtroTicket) || fProp.includes(filtroTicket);
                      });

                      return (
                      <div style={{ background: '#f8fafc', borderTop: '1px solid #e2e8f0', padding: '12px 18px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '10px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '12px', fontWeight: 800, color: '#334155', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <i className="fa-solid fa-list-check" style={{ color: '#2563eb' }}></i>
                            Paradas / Fincas Registradas ({filtroTicket ? `${paradasFiltradas.length} de ${fincasTicket.length}` : fincasTicket.length})
                          </span>

                          {/* FILTRO UNIFICADO POR FINCA O PRODUCTOR */}
                          <div style={{ position: 'relative', width: '220px', maxWidth: '100%' }}>
                            <i
                              className="fa-solid fa-magnifying-glass"
                              style={{
                                position: 'absolute',
                                left: '9px',
                                top: '50%',
                                transform: 'translateY(-50%)',
                                fontSize: '11px',
                                color: '#94a3b8',
                              }}
                            ></i>
                            <input
                              type="text"
                              placeholder="Buscar finca o productor..."
                              value={filtroParadasTicket[item.id] || ''}
                              onChange={(e) => setFiltroParadasTicket((prev) => ({ ...prev, [item.id]: e.target.value }))}
                              style={{
                                width: '100%',
                                height: '28px',
                                paddingLeft: '26px',
                                paddingRight: '22px',
                                fontSize: '11px',
                                border: '1px solid #cbd5e1',
                                borderRadius: '6px',
                                background: '#ffffff',
                                color: '#1e293b',
                                outline: 'none',
                              }}
                            />
                            {filtroParadasTicket[item.id] && (
                              <button
                                type="button"
                                onClick={() => setFiltroParadasTicket((prev) => ({ ...prev, [item.id]: '' }))}
                                style={{
                                  position: 'absolute',
                                  right: '6px',
                                  top: '50%',
                                  transform: 'translateY(-50%)',
                                  background: 'none',
                                  border: 'none',
                                  fontSize: '11px',
                                  color: '#94a3b8',
                                  cursor: 'pointer',
                                  padding: 0,
                                }}
                                title="Limpiar filtro"
                              >
                                <i className="fa-solid fa-circle-xmark"></i>
                              </button>
                            )}
                          </div>
                        </div>

                        <div style={{ maxHeight: '230px', overflowY: 'auto', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '6px' }}>
                          {paradasFiltradas.length === 0 ? (
                            <div style={{ fontSize: '12px', color: '#94a3b8', textAlign: 'center', padding: '14px' }}>
                              {filtroTicket
                                ? `No se encontraron paradas que coincidan con "${filtroTicket}".`
                                : 'No hay paradas registradas aún en este ticket.'}
                            </div>
                          ) : (
                            paradasFiltradas.map((f: any, idx: number) => {
                              const fId = f.id || f.Id || f.rutaId;
                              const fLitros = Number(f.litros ?? f.Litros ?? 0);
                              const fNombre = f.fincaNombre || f.FincaNombre || f.finca || `Finca #${f.fincaId || f.FincaId}`;
                              const fProp = f.propietarioNombre || f.propietario || f.Propietario || 'Productor';
                              const fTipo = (f.tipoLeche || f.TipoLeche || 'VACA').toUpperCase();
                              const esBufala = fTipo.includes('BUFAL');
                              const esAcida = Boolean(f.esAcida || f.EsAcida);

                              return (
                                <div
                                  key={fId || idx}
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    padding: '7px 8px',
                                    borderBottom: idx < paradasFiltradas.length - 1 ? '1px solid #f1f5f9' : 'none',
                                    fontSize: '12px',
                                    borderRadius: '4px',
                                    background: idx % 2 === 0 ? '#fcfcfd' : '#ffffff',
                                  }}
                                >
                                  <div style={{ flex: 1, minWidth: 0, paddingRight: '8px' }}>
                                    <strong style={{ color: '#0f172a', display: 'block', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                                      #{idx + 1} • {fNombre}
                                    </strong>
                                    <span style={{ fontSize: '11px', color: '#64748b' }}>
                                      {fProp} • {esBufala ? '🐃 Búfala' : '🥛 Vaca'}
                                      {esAcida ? ' • ⚠️ Ácida' : ''}
                                      {formatFechaHoraParada(f) && (
                                        <span style={{ marginLeft: '6px', color: '#0284c7', fontWeight: 600 }}>
                                          • <i className="fa-solid fa-clock" style={{ fontSize: '10px' }}></i> {formatFechaHoraParada(f)}
                                        </span>
                                      )}
                                    </span>
                                  </div>

                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    {(f.fotoComprobante || f.FotoComprobante) && (
                                      <button
                                        type="button"
                                        onClick={() => setFotoReciboModal(f.fotoComprobante || f.FotoComprobante)}
                                        className="btn btn-xs"
                                        style={{ padding: '3px 7px', background: '#eff6ff', borderColor: '#bfdbfe', color: '#1d4ed8', fontWeight: 700, borderRadius: '5px' }}
                                        title="Ver foto del recibo dejado en la finca"
                                      >
                                        <i className="fa-solid fa-receipt"></i> Recibo
                                      </button>
                                    )}
                                    {(() => {
                                      const evFotos = parseFotosEvidencia((f as any).fotosEvidenciaJson || (f as any).FotosEvidenciaJson);
                                      if (evFotos.length === 0) return null;
                                      const fCat = fincas.find((fc) => Number(fc.id) === Number(f.fincaId));
                                      return (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setEvidenciasModal({
                                              fincaNombre: f.fincaNombre || fCat?.nombre || `Finca #${f.fincaId}`,
                                              propietarioNombre: f.propietarioNombre || f.propietario || fCat?.propietarioNombre,
                                              telefono: fCat?.telefono,
                                              fecha: f.fecha,
                                              litros: fLitros,
                                              observacion: f.observacion,
                                              fotos: evFotos,
                                            })
                                          }
                                          className="btn btn-xs"
                                          style={{ padding: '3px 7px', background: '#eef2ff', borderColor: '#c7d2fe', color: '#3730a3', fontWeight: 700, borderRadius: '5px' }}
                                          title="Ver evidencias y enviar observación al propietario"
                                        >
                                          <i className="fa-solid fa-images"></i> Evidencias ({evFotos.length})
                                        </button>
                                      );
                                    })()}
                                    {fLitros === 0 ? (
                                      <span
                                        className="badge"
                                        style={{
                                          background: '#fffbeb',
                                          color: '#b45309',
                                          border: '1px solid #fde68a',
                                          fontWeight: 800,
                                          fontSize: '11px',
                                          padding: '2px 8px',
                                          borderRadius: '6px',
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '4px',
                                        }}
                                        title="Parada planificada pendiente por recolectar"
                                      >
                                        ⏳ Pendiente (0 L)
                                      </span>
                                    ) : (
                                      <div style={{ textAlign: 'right' }}>
                                        <span style={{ fontWeight: 800, color: '#16a34a', fontSize: '13px' }}>
                                          {fLitros.toLocaleString()} L
                                        </span>
                                        <span
                                          className="badge"
                                          style={{
                                            display: 'block',
                                            background: '#ecfdf5',
                                            color: '#047857',
                                            border: '1px solid #a7f3d0',
                                            fontWeight: 800,
                                            fontSize: '9.5px',
                                            padding: '1px 5px',
                                            borderRadius: '4px',
                                            marginTop: '1px',
                                          }}
                                        >
                                          🥛 Recolectada
                                        </span>
                                      </div>
                                    )}

                                    {/* BOTONES DE ACCIÓN: + AGREGAR LITROS (si es pendiente del plan) O EDITAR/ELIMINAR (si ya está en BD) */}
                                    {f._esPendientePlan ? (
                                      puedeEditarTicket && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setViajeActivo(item);
                                            const fMatchPlan = fincas.find((fx) => Number(fx.id) === Number(f.fincaId));
                                            const permisosPlan = getPermisosTipoLecheFinca(fMatchPlan);
                                            setFormFinca({
                                              fincaId: Number(f.fincaId),
                                              litros: '',
                                              tipoLeche: permisosPlan.defaultTipo,
                                              esAcida: false,
                                              esDiferido: false,
                                              litrosDiferir: '',
                                              fechaDiferido: '',
                                              cicloDestinoId: 0,
                                              fecha: '',
                                              observacion: '',
                                              fotoComprobante: '',
                                              fotosEvidencia: [],
                                            });
                                            setModalRegistroFinca(true);
                                          }}
                                          className="btn btn-xs"
                                          style={{
                                            background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                                            color: '#ffffff',
                                            border: 'none',
                                            padding: '4px 9px',
                                            borderRadius: '6px',
                                            fontSize: '11px',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                          }}
                                        >
                                          <i className="fa-solid fa-plus"></i> Agregar Litros
                                        </button>
                                      )
                                    ) : (canEditRutas || canDeleteRutas) && puedeEditarTicket && (
                                      <div style={{ display: 'flex', gap: '4px' }}>
                                        {canEditRutas && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                            setViajeActivo(item);
                                            const fMatchEdit = fincas.find((fx) => Number(fx.id) === Number(f.fincaId || f.FincaId));
                                            const permisosEdit = getPermisosTipoLecheFinca(fMatchEdit);
                                            const tipoFinalEdit = permisosEdit.esDual ? (fTipo || permisosEdit.defaultTipo) : permisosEdit.defaultTipo;
                                            const difDefEdit = getDefaultDiferidoDestino(f.fecha || item.fecha);
                                            setFormEditar({
                                              id: fId,
                                              fincaId: f.fincaId || f.FincaId,
                                              fincaNombre: fNombre,
                                              propietarioNombre: fProp,
                                              litros: fLitros,
                                              tipoLeche: tipoFinalEdit,
                                              esAcida: esAcida,
                                              esDiferido: Boolean(f.esDiferido || f.EsDiferido),
                                              litrosDiferir: Boolean(f.esDiferido || f.EsDiferido) ? fLitros : '',
                                              fechaDiferido: difDefEdit.fechaDiferido,
                                              cicloDestinoId: difDefEdit.cicloDestinoId,
                                              fecha: f.fecha || item.fecha || '',
                                              observacion: (f.observacion || f.Observacion || '')
                                                .replace(/Asignada en inicio de ruta\s*\[ORIGEN_PLANIFICACION\]/gi, '')
                                                .replace(/\[ORIGEN_PLANIFICACION\]/gi, '')
                                                .replace(/\[ORIGEN_M[OÓ]VIL\]/gi, '')
                                                .trim(),
                                              fotoComprobante: f.fotoComprobante || (f as any).FotoComprobante || '',
                                              fotosEvidencia: parseFotosEvidencia((f as any).fotosEvidenciaJson || (f as any).FotosEvidenciaJson),
                                            });
                                            setModalEditarRecoleccion(true);
                                          }}
                                          className="btn btn-xs btn-outline"
                                          style={{ padding: '3px 6px', borderColor: '#bfdbfe', color: '#1d4ed8' }}
                                            title="Editar litros de esta finca"
                                          >
                                            <i className="fa-solid fa-pen-to-square"></i>
                                          </button>
                                        )}

                                        {fLitros > 0 ? (
                                          <>
                                            {esAdminOSup && (
                                              <button
                                                type="button"
                                                onClick={async () => {
                                                  const res = await Swal.fire({
                                                    title: '¿Limpiar información de recolección?',
                                                    html: `¿Deseas reiniciar los datos de recolección de <b>${fNombre}</b>?<br/><br/><div style="text-align: left; font-size: 13px; color: #cbd5e1; background: #1e293b; padding: 10px; border-radius: 8px;">
                                                      <p>✅ <b>La finca NO se eliminará</b> del ticket #${item.codigoTicket || item.id}.</p>
                                                      <p>✅ Quedará marcada como <b>NO RECOGIDA (0 Litros)</b> para que el chofer pueda recolectarla.</p>
                                                      <p>⚠️ Se eliminarán los litros registrados (${fLitros} L), foto de comprobante y observaciones.</p>
                                                    </div>`,
                                                    icon: 'warning',
                                                    showCancelButton: true,
                                                    confirmButtonColor: '#2563eb',
                                                    cancelButtonColor: '#64748b',
                                                    confirmButtonText: '<i class="fa-solid fa-eraser"></i> Sí, Limpiar (Dejar Pendiente)',
                                                    cancelButtonText: 'Cancelar',
                                                    background: '#0f172a',
                                                    color: '#ffffff',
                                                  });
                                                  if (res.isConfirmed) {
                                                    limpiarRecoleccionMutation.mutate({ rutaId: fId, controlRutaId: item.id });
                                                  }
                                                }}
                                                className="btn btn-xs btn-outline"
                                                style={{ padding: '3px 6px', borderColor: '#93c5fd', color: '#2563eb', background: '#eff6ff' }}
                                                title="Limpiar datos y marcar como NO RECOGIDA (0 Lts) en el ticket"
                                              >
                                                <i className="fa-solid fa-eraser"></i>
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              disabled
                                              className="btn btn-xs"
                                              style={{
                                                padding: '3px 6px',
                                                background: '#f8fafc',
                                                color: '#94a3b8',
                                                border: '1px solid #cbd5e1',
                                                cursor: 'not-allowed',
                                                opacity: 0.7,
                                              }}
                                              title="Blindaje Activo: Leche ya recolectada en cisterna (> 0 L). No se puede eliminar del ticket."
                                            >
                                              <i className="fa-solid fa-lock" style={{ color: '#10b981' }}></i>
                                            </button>
                                          </>
                                        ) : (
                                          canDeleteRutas && (esAdminOSup || !tieneRutaLogistica) && (
                                            <button
                                              type="button"
                                              onClick={async () => {
                                                if (
                                                  await confirmDialog({
                                                    title: '¿Remover Finca Pendiente?',
                                                    text: `¿Seguro que deseas remover la parada vacía de "${fNombre}" (0 L) del ticket #${item.codigoTicket || item.id}?`,
                                                    icon: 'warning',
                                                    confirmButtonText: 'Sí, remover',
                                                    danger: true,
                                                  })
                                                ) {
                                                  setViajeActivo(item);
                                                  eliminarRecoleccionMutation.mutate(fId);
                                                }
                                              }}
                                              className="btn btn-xs btn-outline"
                                              style={{ padding: '3px 6px', borderColor: '#fecaca', color: '#dc2626' }}
                                              title="Remover finca pendiente (sin leche recogida aún)"
                                            >
                                              <i className="fa-solid fa-trash-can"></i>
                                            </button>
                                          )
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    ); })()}
                  </div>
                );
              })}
            </div>
          )}

          {/* BLOQUE COLAPSABLE DE VIAJES FINALIZADOS DEL DÍA (DATATABLE PROFESIONAL + KPIS) */}
          {ticketsFinalizadosLista.length > 0 && (() => {
            const filasFinalizados = ticketsFinalizadosLista.map((it: any) => {
              const esR = it._tipoTicket === 'RUTA';
              const camObj: any = camiones.find((c: any) => Number(c.id) === Number(it.camionId));
              const camLabel = camObj?.marcaModelo
                ? `${camObj.marcaModelo} · ${camObj.placa}`
                : (it.camionPlaca || camObj?.placa || 'Unidad no asignada');
              const lts = esR
                ? Number(it.totalLitrosFinca || it.totalLitrosRecogidos || it.litrosTotales || 0)
                : Number(
                    it.litrosDespachados ||
                    it.litrosRecibidosCompania ||
                    it.litrosEntregadosCompania ||
                    it.totalLitrosReceptoria ||
                    it.litros ||
                    0
                  );
              const ltsReceptoria = Number(it.totalLitrosReceptoria || it.litrosRecibidosReceptoria || 0);
              const fechaStr = it.fecha ? String(it.fecha).split('T')[0] : '';
              const fechaFmt = fechaStr
                ? (() => {
                    const [yy, mm, dd] = fechaStr.split('-');
                    return dd && mm && yy ? `${dd}/${mm}/${yy}` : fechaStr;
                  })()
                : '—';
              const chofer = it.nombreConductor || it.choferNombre || it.conductorNombre || (esR ? 'Sin chofer' : 'Despacho Planta');
              const rutaODestino = esR
                ? (it.rutasLogisticasNombres || it.rutaLogisticaNombre || it.rutaNombre || 'LIBRE')
                : (it.nombreCompania || it.companiaNombre || it.nombreCompaniaDestino || 'Compañía');
              return {
                ...it,
                _esR: esR,
                _camLabel: camLabel,
                _lts: lts,
                _ltsReceptoria: ltsReceptoria,
                _fechaFmt: fechaFmt,
                _chofer: chofer,
                _rutaODestino: rutaODestino,
                _estadoLabel: String(it.estado || 'FINALIZADO').toUpperCase(),
              };
            });

            const totalRutasFin = filasFinalizados.filter((r: any) => r._esR).length;
            const totalSalidasFin = filasFinalizados.filter((r: any) => !r._esR).length;
            const totalLitrosFin = filasFinalizados.reduce((acc: number, r: any) => acc + Number(r._lts || 0), 0);

            const colsFinalizados: ColumnDef<any>[] = [
              {
                accessorKey: 'id',
                header: 'Ticket / Fecha',
                sortable: true,
                cell: (r: any) => (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span style={{ fontFamily: 'monospace', fontWeight: 900, fontSize: '13px', color: 'var(--text-primary, #0f172a)' }}>
                      #{r.codigoTicket || r.id}
                    </span>
                    <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>
                      <i className="fa-regular fa-calendar mr-1"></i>{r._fechaFmt}
                    </span>
                  </div>
                ),
              },
              {
                accessorKey: '_tipoTicket',
                header: 'Tipo',
                sortable: true,
                cell: (r: any) => (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontSize: '11px',
                      fontWeight: 800,
                      padding: '4px 10px',
                      borderRadius: '999px',
                      background: r._esR ? '#dbeafe' : '#f3e8ff',
                      color: r._esR ? '#1d4ed8' : '#7e22ce',
                      border: r._esR ? '1px solid #bfdbfe' : '1px solid #d8b4fe',
                    }}
                  >
                    <i className={`fa-solid ${r._esR ? 'fa-route' : 'fa-truck-ramp-box'}`}></i>
                    {r._esR ? 'RUTA' : 'SALIDA'}
                  </span>
                ),
              },
              {
                accessorKey: '_chofer',
                header: 'Chofer & Unidad',
                sortable: true,
                cell: (r: any) => (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <span style={{ fontWeight: 800, fontSize: '13px', color: 'var(--text-primary, #0f172a)' }}>
                      {r._chofer}
                    </span>
                    <span style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>
                      <i className="fa-solid fa-truck mr-1 text-slate-400"></i>
                      {r._camLabel}
                    </span>
                  </div>
                ),
              },
              {
                accessorKey: '_rutaODestino',
                header: 'Ruta / Destino',
                sortable: true,
                cell: (r: any) => {
                  const esLibre = r._esR && String(r._rutaODestino || '').trim().toUpperCase() === 'LIBRE';
                  return esLibre ? (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        padding: '3px 9px',
                        borderRadius: '999px',
                        background: '#f1f5f9',
                        color: '#334155',
                        border: '1px solid #cbd5e1',
                        letterSpacing: '0.4px',
                      }}
                    >
                      LIBRE
                    </span>
                  ) : (
                    <span
                      style={{
                        fontSize: '12.5px',
                        fontWeight: 700,
                        color: r._esR ? 'var(--text-primary, #0f172a)' : '#7e22ce',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                    >
                      {!r._esR && <i className="fa-solid fa-arrow-right text-purple-500"></i>}
                      {r._rutaODestino}
                    </span>
                  );
                },
              },
              {
                accessorKey: '_lts',
                header: 'Volumen',
                sortable: true,
                style: { textAlign: 'right' },
                cell: (r: any) => (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '2px' }}>
                    <span style={{ fontFamily: 'monospace', fontWeight: 900, fontSize: '14px', color: r._lts > 0 ? '#0284c7' : '#94a3b8' }}>
                      {r._lts.toLocaleString()} L
                    </span>
                    {r._esR && r._ltsReceptoria > 0 && (
                      <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#059669' }}>
                        Silos: {r._ltsReceptoria.toLocaleString()} L
                      </span>
                    )}
                  </div>
                ),
              },
              {
                accessorKey: '_estadoLabel',
                header: 'Estado',
                sortable: true,
                style: { textAlign: 'center' },
                cell: (r: any) => (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '11px',
                      fontWeight: 800,
                      padding: '4px 10px',
                      borderRadius: '999px',
                      background: '#ecfdf5',
                      color: '#047857',
                      border: '1px solid #a7f3d0',
                    }}
                  >
                    <i className="fa-solid fa-check"></i>
                    {r._estadoLabel}
                  </span>
                ),
              },
              {
                header: 'Detalle',
                style: { textAlign: 'center' },
                cell: (r: any) =>
                  r._esR ? (
                    <button
                      type="button"
                      onClick={() => abrirTimelapse(r)}
                      className="btn btn-xs btn-outline"
                      style={{
                        fontSize: '11.5px',
                        fontWeight: 800,
                        padding: '5px 11px',
                        borderRadius: '8px',
                        color: '#1d4ed8',
                        borderColor: '#bfdbfe',
                        background: '#eff6ff',
                      }}
                      title="Ver recorrido, paradas y auditoría"
                    >
                      <i className="fa-solid fa-timeline mr-1.5"></i> Ver
                    </button>
                  ) : (
                    <span style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 600 }}>Solo lectura</span>
                  ),
              },
            ];

            return (
              <div
                className="content-card"
                style={{
                  marginTop: '18px',
                  padding: '0',
                  borderRadius: '14px',
                  border: '1px solid var(--border-color, #cbd5e1)',
                  overflow: 'hidden',
                  boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
                }}
              >
                <div
                  onClick={() => setMostrarFinalizados((v) => !v)}
                  style={{
                    padding: '14px 18px',
                    background: 'var(--bg-subtle, #f8fafc)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '12px',
                    cursor: 'pointer',
                    userSelect: 'none',
                    borderBottom: mostrarFinalizados ? '1px solid var(--border-color, #e2e8f0)' : 'none',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <i
                      className={`fa-solid fa-chevron-${mostrarFinalizados ? 'down' : 'right'}`}
                      style={{ color: '#64748b', fontSize: '13px' }}
                    ></i>
                    <div>
                      <div style={{ fontSize: '14.5px', fontWeight: 900, color: 'var(--text-primary, #0f172a)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <i className="fa-solid fa-circle-check text-emerald-600"></i>
                        <span>Finalizados del Día ({filasFinalizados.length})</span>
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                        Solo lectura · Para editar o auditar usa Control de Viajes
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '11.5px', fontWeight: 800, padding: '3px 9px', borderRadius: '8px', background: '#dbeafe', color: '#1d4ed8' }}>
                        🛣️ {totalRutasFin} Rutas
                      </span>
                      <span style={{ fontSize: '11.5px', fontWeight: 800, padding: '3px 9px', borderRadius: '8px', background: '#f3e8ff', color: '#7e22ce' }}>
                        📤 {totalSalidasFin} Salidas
                      </span>
                      <span style={{ fontSize: '11.5px', fontWeight: 900, padding: '3px 10px', borderRadius: '8px', background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontFamily: 'monospace' }}>
                        🥛 {totalLitrosFin.toLocaleString()} L
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate('/viajes');
                    }}
                    className="btn btn-xs btn-outline"
                    style={{ fontSize: '12px', fontWeight: 800, padding: '6px 12px', borderRadius: '8px' }}
                  >
                    Abrir en Control de Viajes <i className="fa-solid fa-arrow-up-right-from-square ml-1.5"></i>
                  </button>
                </div>

                {mostrarFinalizados && (
                  <div style={{ padding: '14px 16px' }}>
                    <DataTable
                      data={filasFinalizados}
                      columns={colsFinalizados}
                      searchPlaceholder="Buscar por ticket, chofer, camión, ruta o destino..."
                      searchFilter={(r: any, term: string) => {
                        const q = term.toLowerCase();
                        return (
                          String(r.id || '').includes(q) ||
                          String(r.codigoTicket || '').toLowerCase().includes(q) ||
                          String(r._chofer || '').toLowerCase().includes(q) ||
                          String(r._camLabel || '').toLowerCase().includes(q) ||
                          String(r._rutaODestino || '').toLowerCase().includes(q) ||
                          String(r._tipoTicket || '').toLowerCase().includes(q) ||
                          String(r._estadoLabel || '').toLowerCase().includes(q)
                        );
                      }}
                      pageSizeDefault={10}
                      exportFileName={`Finalizados_Dia_${fechaFiltro || 'hoy'}`}
                      emptyMessage="No hay viajes finalizados que coincidan con la búsqueda."
                    />
                  </div>
                )}
              </div>
            );
          })()}
              </>
            );
          })()}
        </div>
      )}

      {/* ========================================================================= */}
      {/* VISTA 2: DETALLE POR FINCAS (HISTORIAL / BUSCADOR - SOLO LECTURA)          */}
      {/* ========================================================================= */}
      {modoVista === 'fincas' && (
        <div className="space-y-4">
          {/* TARJETAS RESUMEN DE LITROS Y CALIDAD */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
            <div className="content-card" style={{ padding: '14px 16px', borderLeft: '4px solid #0284c7', borderRadius: '10px' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>Total Litros Recogidos</span>
              <strong style={{ fontSize: '20px', color: '#0284c7', display: 'block', marginTop: '4px', fontWeight: 800 }}>
                {totalesRecoleccion.total.toLocaleString()} Lts
              </strong>
            </div>

            <div className="content-card" style={{ padding: '14px 16px', borderLeft: '4px solid #16a34a', borderRadius: '10px' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>🥛 Leche de Vaca</span>
              <strong style={{ fontSize: '20px', color: '#16a34a', display: 'block', marginTop: '4px', fontWeight: 800 }}>
                {totalesRecoleccion.vaca.toLocaleString()} Lts
              </strong>
            </div>

            {hasBufala && (
              <div className="content-card" style={{ padding: '14px 16px', borderLeft: '4px solid #9333ea', borderRadius: '10px' }}>
                <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>🐃 Leche de Búfala</span>
                <strong style={{ fontSize: '20px', color: '#9333ea', display: 'block', marginTop: '4px', fontWeight: 800 }}>
                  {totalesRecoleccion.bufala.toLocaleString()} Lts
                </strong>
              </div>
            )}

            <div className="content-card" style={{ padding: '14px 16px', borderLeft: '4px solid #dc2626', borderRadius: '10px' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>⚠️ Leche Ácida</span>
              <strong style={{ fontSize: '20px', color: '#dc2626', display: 'block', marginTop: '4px', fontWeight: 800 }}>
                {totalesRecoleccion.acida.toLocaleString()} Lts
              </strong>
            </div>

            <div className="content-card" style={{ padding: '14px 16px', borderLeft: '4px solid #4f46e5', borderRadius: '10px' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>Fincas Recolectadas</span>
              <strong style={{ fontSize: '20px', color: '#4f46e5', display: 'block', marginTop: '4px', fontWeight: 800 }}>
                {recoleccionesFiltradas.length} Fincas
              </strong>
            </div>
          </div>

          {/* TABLA HISTORIAL / BUSCADOR (SIN EDICIÓN NI ELIMINACIÓN) */}
          <div className="content-card" style={{ padding: '20px', borderRadius: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <i className="fa-solid fa-clock-rotate-left" style={{ color: '#2563eb' }}></i>
                  Historial & Buscador General de Recolecciones en Campo ({fechaFiltro})
                </h3>
                <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: '#64748b' }}>
                  Auditoría de cargas por finca. La edición o remoción de paradas se realiza estrictamente dentro del ticket correspondiente mientras esté abierto.
                </p>
              </div>

              {(filtroDetalleChoferId || filtroDetalleFincaId) && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span className="badge" style={{ background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', fontSize: '11.5px', padding: '5px 12px', fontWeight: 700, borderRadius: '8px' }}>
                    <i className="fa-solid fa-filter" style={{ marginRight: '5px' }}></i>
                    Mostrando {recoleccionesFiltradas.length} paradas filtradas
                  </span>
                </div>
              )}
            </div>

            {/* BARRA DE FILTROS DESPLEGABLES CON BÚSQUEDA INTEGRADA */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                gap: '14px',
                background: '#f8fafc',
                padding: '14px 16px',
                borderRadius: '10px',
                border: '1.5px solid #e2e8f0',
                marginBottom: '16px',
                alignItems: 'end',
              }}
            >
              {/* Filtro Chofer con Buscador */}
              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <i className="fa-solid fa-user-tie" style={{ color: '#0284c7' }}></i>
                  Filtrar por Chofer / Conductor:
                </label>
                <ChoferSelect
                  value={filtroDetalleChoferId || undefined}
                  onChange={(val) => setFiltroDetalleChoferId(val ? Number(val) : null)}
                  placeholder="-- Todos los Choferes --"
                  allowClear={true}
                />
              </div>

              {/* Filtro Finca con Buscador */}
              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <i className="fa-solid fa-cow" style={{ color: '#16a34a' }}></i>
                  Filtrar por Finca Ganadera:
                </label>
                <FincaSelect
                  value={filtroDetalleFincaId || undefined}
                  onChange={(val) => setFiltroDetalleFincaId(val ? Number(val) : null)}
                  placeholder="-- Todas las Fincas Ganaderas --"
                  allowClear={true}
                />
              </div>

              {/* Botón de limpiar filtros cuando alguno esté seleccionado */}
              {(filtroDetalleChoferId || filtroDetalleFincaId) && (
                <div style={{ display: 'flex', alignItems: 'flex-end', height: '100%' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setFiltroDetalleChoferId(null);
                      setFiltroDetalleFincaId(null);
                    }}
                    className="btn btn-outline"
                    style={{
                      height: '38px',
                      padding: '0 14px',
                      fontSize: '12px',
                      fontWeight: 700,
                      borderColor: '#fca5a5',
                      color: '#dc2626',
                      background: '#ffffff',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      borderRadius: '8px',
                    }}
                    title="Restablecer filtros de chofer y finca"
                  >
                    <i className="fa-solid fa-filter-circle-xmark"></i>
                    Limpiar Filtros
                  </button>
                </div>
              )}
            </div>

            <DataTable
              data={recoleccionesFiltradas}
              columns={columnsRecolecciones}
              isLoading={loadingRecolecciones}
              searchPlaceholder="Buscar por finca, ganadero, conductor, ticket..."
              exportFileName={`recolecciones_campo_${fechaFiltro}`}
              pageSizeDefault={15}
            />
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: TIMELAPSE DE RECORRIDO (SECUENCIA Y HORAS DE PARADAS)            */}
      {/* ========================================================================= */}
      {modalTimelapse && timelapseData && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(15, 23, 42, 0.7)', backdropFilter: 'blur(4px)', padding: '16px' }}>
          <div className="content-card" style={{ width: '100%', maxWidth: '780px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', padding: 0, borderRadius: '16px', overflow: 'hidden' }}>
            {/* CABECERA TIMELAPSE */}
            <div style={{ padding: '20px 24px', background: 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)', color: '#ffffff', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <span className="badge" style={{ background: '#3b82f6', color: '#ffffff', fontWeight: 800, fontSize: '11px' }}>
                    <i className="fa-solid fa-truck"></i> {timelapseData.camion}
                  </span>
                  <span style={{ fontSize: '13px', color: '#cbd5e1' }}>• Chofer: <strong style={{ color: '#ffffff' }}>{timelapseData.chofer}</strong></span>
                </div>
                <h3 style={{ margin: 0, fontSize: '19px', fontWeight: 800, color: '#ffffff' }}>
                  <i className="fa-solid fa-timeline" style={{ color: '#38bdf8', marginRight: '8px' }}></i>
                  Timelapse de Paradas — {timelapseData.rutaNombre}
                </h3>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                {timelapseData.esFinalizado ? (
                  <span
                    style={{
                      background: 'rgba(100, 116, 139, 0.2)',
                      border: '1.5px solid #64748b',
                      color: '#cbd5e1',
                      padding: '4px 12px',
                      borderRadius: '20px',
                      fontSize: '11px',
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                    title="Viaje finalizado y conciliado por Receptoría"
                  >
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#94a3b8', display: 'inline-block' }}></span>
                    FINALIZADO
                  </span>
                ) : timelapseData.estaEnReceptoria ? (
                  <>
                  <span
                    style={{
                      background: 'rgba(245, 158, 11, 0.15)',
                      border: '1px solid #f59e0b',
                      color: '#fbbf24',
                      padding: '4px 10px',
                      borderRadius: '20px',
                      fontSize: '11px',
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                    title="Ticket despachado hacia Receptoría: fincas en modo solo lectura"
                  >
                    <i className="fa-solid fa-lock text-[11px]"></i>
                    EN RECEPTORÍA (SOLO LECTURA)
                  </span>
                  {canAccessReceptoria && (
                    <button
                      type="button"
                      onClick={() => {
                        setModalTimelapse(false);
                        irAReceptoriaConFecha(viajeActivo);
                      }}
                      style={{
                        background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                        border: 'none',
                        color: '#ffffff',
                        padding: '5px 12px',
                        borderRadius: '20px',
                        fontSize: '11px',
                        fontWeight: 800,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        cursor: 'pointer',
                      }}
                    >
                      <i className="fa-solid fa-arrow-up-right-from-square"></i>
                      Ir a Receptoría ({formatearFechaCortaDMY(extraerFechaYmdTicket(viajeActivo))})
                    </button>
                  )}
                  </>
                ) : (
                  <span
                    style={{
                      background: 'rgba(16, 185, 129, 0.15)',
                      border: '1px solid #10b981',
                      color: '#34d399',
                      padding: '4px 10px',
                      borderRadius: '20px',
                      fontSize: '11px',
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                    title="Sondeo activo: las paradas registradas en la app móvil aparecen automáticamente sin recargar la página"
                  >
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#10b981', display: 'inline-block' }}></span>
                    EN VIVO (Sin Recargar)
                  </span>
                )}
                <button type="button" onClick={() => setModalTimelapse(false)} style={{ background: 'none', border: 'none', fontSize: '20px', color: '#e2e8f0', cursor: 'pointer' }}>
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>
            </div>

            <style>{`
              @keyframes pulseColorMovil {
                0% {
                  background-color: #ecfdf5;
                  border-color: #10b981;
                  box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.6), 0 4px 14px rgba(16, 185, 129, 0.2);
                }
                50% {
                  background-color: #fef3c7;
                  border-color: #f59e0b;
                  box-shadow: 0 0 0 8px rgba(245, 158, 11, 0.35), 0 6px 18px rgba(245, 158, 11, 0.3);
                }
                100% {
                  background-color: #ecfdf5;
                  border-color: #10b981;
                  box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.6), 0 4px 14px rgba(16, 185, 129, 0.2);
                }
              }
              @keyframes badgePulse {
                0%, 100% { transform: scale(1); opacity: 1; }
                50% { transform: scale(1.05); opacity: 0.88; }
              }
            `}</style>

            {/* BARRA DE PROGRESO DE CARGA */}
            <div style={{ background: '#f8fafc', padding: '14px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <span style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>Carga a Bordo / Capacidad</span>
                <div style={{ fontSize: '17px', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
                  {timelapseData.totalLitros.toLocaleString()} / {timelapseData.capacidadMax.toLocaleString()} Lts ({timelapseData.porcentajeLlenado}%)
                </div>
              </div>

              <div style={{ textAlign: 'right' }}>
                <span style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase' }}>Progreso del Circuito</span>
                <div style={{ fontSize: '15px', fontWeight: 800, color: '#2563eb', marginTop: '2px' }}>
                  {timelapseData.esFinalizado
                    ? `${timelapseData.paradas.length} paradas recolectadas (Finalizado)`
                    : timelapseData.tieneRuta
                      ? `${timelapseData.paradas.length} de ${timelapseData.totalParadasEstimadas} paradas`
                      : `${timelapseData.paradas.length} paradas registradas`}
                </div>
              </div>
            </div>

            {/* BUSCADOR UNIFICADO EN TIMELAPSE (FINCA O PRODUCTOR) */}
            <div style={{ background: '#f8fafc', padding: '10px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <i
                  className="fa-solid fa-magnifying-glass"
                  style={{
                    position: 'absolute',
                    left: '12px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    fontSize: '12px',
                    color: '#94a3b8',
                  }}
                ></i>
                <input
                  type="text"
                  placeholder="Buscar finca o productor en este recorrido..."
                  value={busquedaTimelapse}
                  onChange={(e) => setBusquedaTimelapse(e.target.value)}
                  style={{
                    width: '100%',
                    height: '34px',
                    paddingLeft: '32px',
                    paddingRight: '28px',
                    fontSize: '12px',
                    border: '1px solid #cbd5e1',
                    borderRadius: '8px',
                    background: '#ffffff',
                    color: '#0f172a',
                    outline: 'none',
                  }}
                />
                {busquedaTimelapse && (
                  <button
                    type="button"
                    onClick={() => setBusquedaTimelapse('')}
                    style={{
                      position: 'absolute',
                      right: '10px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      fontSize: '12px',
                      color: '#94a3b8',
                      cursor: 'pointer',
                      padding: 0,
                    }}
                    title="Limpiar búsqueda"
                  >
                    <i className="fa-solid fa-circle-xmark"></i>
                  </button>
                )}
              </div>
            </div>

            {/* CUERPO CON LÍNEA DE TIEMPO */}
            {(() => {
              const term = busquedaTimelapse.trim().toLowerCase();
              const paradasFiltradas = timelapseData.paradas.filter((p: any) => {
                if (!term) return true;
                const fNombre = String(p.fincaNombre || p.nombreFinca || p.finca || '').toLowerCase();
                const fProp = String(p.propietarioNombre || p.propietario || p.Propietario || p.productor || '').toLowerCase();
                return fNombre.includes(term) || fProp.includes(term);
              });
              const pendientesFiltradas = timelapseData.pendientes.filter((f: any) => {
                if (!term) return true;
                const fNombre = String(f.nombre || f.fincaNombre || '').toLowerCase();
                const fProp = String(f.propietario || f.propietarioNombre || '').toLowerCase();
                return fNombre.includes(term) || fProp.includes(term);
              });

              return (
                <div style={{ padding: '24px', overflowY: 'auto', flex: 1, maxHeight: '60vh' }}>
                  {paradasFiltradas.length === 0 && pendientesFiltradas.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '40px', color: '#94a3b8' }}>
                      <i className="fa-solid fa-clock" style={{ fontSize: '36px', opacity: 0.5, marginBottom: '10px', display: 'block' }}></i>
                      {term
                        ? `No se encontraron paradas que coincidan con "${term}".`
                        : 'El camión aún no ha registrado paradas y no tiene rutas asignadas.'}
                    </div>
                  ) : (
                    <div style={{ position: 'relative', paddingLeft: '32px' }}>
                      <div style={{ position: 'absolute', left: '11px', top: '12px', bottom: '12px', width: '3px', background: '#e2e8f0', borderRadius: '2px' }}></div>

                      {/* 1. PARADAS YA RECOLECTADAS (EN VERDE, RESPETANDO ORDEN CRONOLÓGICO / LLENADO DE LITROS) */}
                      {paradasFiltradas.map((p, idx) => {
                    const horaStr = formatFechaHoraParada(p, true) || p.horaRecoleccion || 'Registrado';
                    const esBufala = (p.tipoLeche || '').toUpperCase().includes('BUFAL');
                    const esMovil = esOrigenMovil(p);
                    const titilando = estaTitilando(p);
                    const tiempoRef = paradasDetectadasEnSesion[p.id] || getTimestampParada(p);
                    const segRestantes = Math.max(0, Math.ceil((25000 - (nowTick - tiempoRef)) / 1000));

                    return (
                      <div key={p.id} style={{ position: 'relative', marginBottom: '20px' }}>
                        <div
                          style={{
                            position: 'absolute',
                            left: '-32px',
                            top: '4px',
                            width: '24px',
                            height: '24px',
                            borderRadius: '50%',
                            background: titilando ? '#f59e0b' : '#10b981',
                            color: '#ffffff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '11px',
                            fontWeight: 800,
                            boxShadow: titilando ? '0 0 0 5px rgba(245, 158, 11, 0.45)' : '0 0 0 4px #d1fae5',
                            transition: 'all 0.3s ease',
                          }}
                        >
                          {idx + 1}
                        </div>

                        <div
                          style={{
                            background: titilando ? undefined : '#ffffff',
                            border: titilando ? '2.5px solid #10b981' : '1px solid #a7f3d0',
                            borderRadius: '12px',
                            padding: '12px 16px',
                            boxShadow: titilando ? undefined : '0 2px 6px rgba(16, 185, 129, 0.08)',
                            animation: titilando ? 'pulseColorMovil 1.3s infinite ease-in-out' : undefined,
                            transition: 'all 0.4s ease',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px' }}>
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <strong style={{ fontSize: '14.5px', color: '#0f172a' }}>
                                  #{idx + 1} • {p.fincaNombre || `Finca #${p.fincaId}`}
                                </strong>

                                <span style={{ fontSize: '10.5px', color: '#047857', background: '#d1fae5', border: '1px solid #6ee7b7', padding: '1px 7px', borderRadius: '4px', fontWeight: 800 }}>
                                  <i className="fa-solid fa-circle-check"></i> Recolectado
                                </span>

                                {/* BADGE DE ORIGEN & NOTIFICACIÓN TITILANTE */}
                                {titilando ? (
                                  <span
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      background: '#059669',
                                      color: '#ffffff',
                                      fontSize: '11px',
                                      fontWeight: 800,
                                      padding: '3px 8px',
                                      borderRadius: '6px',
                                      animation: 'badgePulse 0.9s infinite ease-in-out',
                                      boxShadow: '0 2px 6px rgba(5, 150, 105, 0.35)',
                                    }}
                                  >
                                    <i className="fa-solid fa-mobile-screen-button"></i> 📲 NUEVO DESDE APP MÓVIL ({segRestantes}s)
                                  </span>
                                ) : esMovil ? (
                                  <span
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      background: '#ecfdf5',
                                      color: '#059669',
                                      fontSize: '10.5px',
                                      fontWeight: 700,
                                      padding: '2px 7px',
                                      borderRadius: '6px',
                                      border: '1px solid #a7f3d0',
                                    }}
                                  >
                                    <i className="fa-solid fa-mobile-screen"></i> App Móvil
                                  </span>
                                ) : (
                                  <span
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      background: '#f1f5f9',
                                      color: '#475569',
                                      fontSize: '10.5px',
                                      fontWeight: 600,
                                      padding: '2px 7px',
                                      borderRadius: '6px',
                                    }}
                                  >
                                    <i className="fa-solid fa-desktop"></i> Web
                                  </span>
                                )}

                                {esBufala && (
                                  <span style={{ fontSize: '10.5px', color: '#ea580c', background: '#fff7ed', border: '1px solid #fed7aa', padding: '1px 6px', borderRadius: '4px', fontWeight: 800 }}>
                                    🐃 Búfala
                                  </span>
                                )}
                                {p.esAcida && (
                                  <span style={{ fontSize: '10.5px', color: '#dc2626', background: '#fef2f2', border: '1px solid #fecaca', padding: '1px 6px', borderRadius: '4px', fontWeight: 800 }}>
                                    ⚠️ Ácida
                                  </span>
                                )}
                                {p.fotoComprobante && (
                                  <button
                                    type="button"
                                    onClick={() => setFotoReciboModal(p.fotoComprobante)}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      background: '#eff6ff',
                                      color: '#1d4ed8',
                                      fontSize: '10.5px',
                                      fontWeight: 700,
                                      padding: '2px 8px',
                                      borderRadius: '6px',
                                      border: '1px solid #bfdbfe',
                                      cursor: 'pointer',
                                    }}
                                  >
                                    <i className="fa-solid fa-receipt"></i> Recibo Finca
                                  </button>
                                )}
                              </div>

                              <span style={{ fontSize: '12px', color: '#64748b', display: 'block', marginTop: '2px' }}>
                                Productor: {p.propietarioNombre || p.propietario || 'No especificado'}
                              </span>
                            </div>

                            <div style={{ textAlign: 'right' }}>
                              <span style={{ fontSize: '16px', fontWeight: 800, color: '#059669' }}>
                                +{p.litros.toLocaleString()} Lts
                              </span>
                              <span style={{ fontSize: '11px', color: '#64748b', display: 'block', marginTop: '2px' }}>
                                Hora: <strong style={{ color: '#0f172a' }}>{horaStr}</strong>
                              </span>
                            </div>
                          </div>

                          {/* Panel Enriquecido de Notas, Comentarios y Galería Visual de Evidencias */}
                          {(() => {
                            const evFotos = parseFotosEvidencia((p as any).fotosEvidenciaJson || (p as any).FotosEvidenciaJson);
                            const notaLimpia = String(p.observacion || '').trim();
                            const tieneRecibo = Boolean(p.fotoComprobante);
                            const totalEvidencias = (tieneRecibo ? 1 : 0) + evFotos.length;
                            if (!notaLimpia && totalEvidencias === 0) return null;

                            const lineasNota = notaLimpia
                              ? notaLimpia.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
                              : [];

                            return (
                              <div
                                style={{
                                  marginTop: '10px',
                                  padding: '10px 12px',
                                  borderRadius: '10px',
                                  background: notaLimpia ? '#fffbeb' : '#f8fafc',
                                  border: `1px solid ${notaLimpia ? '#fde68a' : '#e2e8f0'}`,
                                  borderLeft: `3.5px solid ${notaLimpia ? '#f59e0b' : '#2563eb'}`,
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: lineasNota.length > 0 || totalEvidencias > 0 ? '6px' : 0 }}>
                                  <span style={{ fontSize: '10.5px', fontWeight: 800, color: notaLimpia ? '#b45309' : '#1d4ed8', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                    <i className={`fa-solid ${notaLimpia ? 'fa-comment-dots' : 'fa-camera'}`}></i>
                                    {notaLimpia ? 'Observaciones y Evidencias' : 'Evidencias Fotográficas'}
                                  </span>
                                  {totalEvidencias > 0 && (
                                    <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe', padding: '1px 7px', borderRadius: '999px' }}>
                                      📎 {totalEvidencias} {totalEvidencias === 1 ? 'foto' : 'fotos'}
                                    </span>
                                  )}
                                </div>

                                {lineasNota.length > 0 && (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: totalEvidencias > 0 ? '9px' : 0 }}>
                                    {lineasNota.map((linea, lIdx) => (
                                      <div
                                        key={lIdx}
                                        style={{
                                          fontSize: '12.5px',
                                          color: '#1e293b',
                                          fontWeight: 500,
                                          lineHeight: 1.45,
                                          display: 'flex',
                                          alignItems: 'flex-start',
                                          gap: '6px',
                                        }}
                                      >
                                        {lineasNota.length > 1 && (
                                          <span style={{ color: '#d97706', fontWeight: 900 }}>•</span>
                                        )}
                                        <span>{linea.replace(/^[•\-]\s*/, '')}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {totalEvidencias > 0 && (
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                    {tieneRecibo && (
                                      <button
                                        type="button"
                                        onClick={() => setFotoReciboModal(p.fotoComprobante)}
                                        title="Ver foto del Recibo de Finca"
                                        style={{
                                          display: 'flex',
                                          flexDirection: 'column',
                                          alignItems: 'center',
                                          width: '86px',
                                          padding: '4px',
                                          borderRadius: '8px',
                                          border: '1px solid #bfdbfe',
                                          background: '#ffffff',
                                          cursor: 'pointer',
                                          overflow: 'hidden',
                                        }}
                                      >
                                        <img
                                          src={p.fotoComprobante}
                                          alt="Recibo Finca"
                                          style={{ width: '100%', height: '54px', objectFit: 'cover', borderRadius: '5px', display: 'block' }}
                                        />
                                        <span style={{ fontSize: '10px', fontWeight: 800, color: '#1d4ed8', marginTop: '4px', width: '100%', textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                          🧾 Recibo
                                        </span>
                                      </button>
                                    )}
                                    {evFotos.map((ev, evIdx) => (
                                      <button
                                        key={evIdx}
                                        type="button"
                                        onClick={() => setFotoReciboModal(ev.imagen)}
                                        title={`Ver evidencia: ${ev.titulo || `Evidencia #${evIdx + 1}`}`}
                                        style={{
                                          display: 'flex',
                                          flexDirection: 'column',
                                          alignItems: 'center',
                                          width: '86px',
                                          padding: '4px',
                                          borderRadius: '8px',
                                          border: '1px solid #fde68a',
                                          background: '#ffffff',
                                          cursor: 'pointer',
                                          overflow: 'hidden',
                                        }}
                                      >
                                        <img
                                          src={ev.imagen}
                                          alt={ev.titulo || `Evidencia ${evIdx + 1}`}
                                          style={{ width: '100%', height: '54px', objectFit: 'cover', borderRadius: '5px', display: 'block' }}
                                        />
                                        <span style={{ fontSize: '10px', fontWeight: 700, color: '#92400e', marginTop: '4px', width: '100%', textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                          📷 {ev.titulo || `Evidencia ${evIdx + 1}`}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })()}

                          <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11.5px' }}>
                            <span style={{ color: '#64748b' }}>
                              Acumulado en cisterna: <strong style={{ color: '#0284c7' }}>{p.acumulado.toLocaleString()} Lts</strong> ({p.porcentajeCarga}%)
                            </span>
                            {p.minutosDesdeAnterior !== null && (
                              <span style={{ color: '#059669', fontWeight: 700, background: '#ecfdf5', padding: '2px 8px', borderRadius: '6px' }}>
                                ⏱️ {p.minutosDesdeAnterior} min de trayecto
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* 2. PARADAS PENDIENTES DE LA RUTA (EN COLOR GRIS, CON BOTÓN "+ AGREGAR LITROS", SOLO SI EL TICKET SIGUE ABIERTO) */}
                  {!timelapseData.esFinalizado && pendientesFiltradas.map((f, i) => {
                    const numParada = timelapseData.paradas.length + i + 1;
                    return (
                      <div key={f.id} style={{ position: 'relative', marginBottom: '18px' }}>
                        {/* CÍRCULO EN GRIS */}
                        <div
                          style={{
                            position: 'absolute',
                            left: '-32px',
                            top: '4px',
                            width: '24px',
                            height: '24px',
                            borderRadius: '50%',
                            background: '#94a3b8',
                            color: '#ffffff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '11px',
                            fontWeight: 800,
                            boxShadow: '0 0 0 4px #f1f5f9',
                          }}
                        >
                          {numParada}
                        </div>

                        {/* TARJETA EN GRIS */}
                        <div
                          style={{
                            background: '#f8fafc',
                            border: '1.5px dashed #cbd5e1',
                            borderRadius: '12px',
                            padding: '12px 16px',
                            transition: 'all 0.2s ease',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <strong style={{ fontSize: '14.5px', color: '#475569' }}>
                                  #{numParada} • {f.nombre}
                                </strong>

                                <span style={{ fontSize: '10.5px', color: '#64748b', background: '#f1f5f9', border: '1px solid #e2e8f0', padding: '1px 6px', borderRadius: '4px', fontWeight: 700 }}>
                                  ⏳ Pendiente
                                </span>

                                {f.tipoLeche && f.tipoLeche.toUpperCase().includes('BUFAL') && (
                                  <span style={{ fontSize: '10.5px', color: '#ea580c', background: '#fff7ed', border: '1px solid #fed7aa', padding: '1px 6px', borderRadius: '4px', fontWeight: 700 }}>
                                    🐃 Búfala
                                  </span>
                                )}

                                {/* BOTÓN AGREGAR LITROS DIRECTO EN LA FINCA (O BADGE SI ESTÁ EN RECEPTORÍA) */}
                                {timelapseData.estaEnReceptoria ? (
                                  <span
                                    style={{
                                      fontSize: '11px',
                                      color: '#b45309',
                                      background: '#fef3c7',
                                      border: '1px solid #fde68a',
                                      padding: '2px 8px',
                                      borderRadius: '6px',
                                      fontWeight: 800,
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                    }}
                                  >
                                    <i className="fa-solid fa-lock text-[10px]"></i> Bloqueado en Receptoría
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (viajeTimelapse) {
                                        setViajeActivo(viajeTimelapse);
                                      }
                                      const permisosTl = getPermisosTipoLecheFinca(f);
                                      setFormFinca({
                                        fincaId: f.id,
                                        litros: '',
                                        tipoLeche: permisosTl.defaultTipo,
                                        esAcida: false,
                                        esDiferido: false,
                                        litrosDiferir: '',
                                        fechaDiferido: '',
                                        cicloDestinoId: 0,
                                        fecha: viajeTimelapse?.fecha ? viajeTimelapse.fecha.split('T')[0] : (fechaFiltro || hoyStr),
                                        observacion: '',
                                        fotoComprobante: '',
                                        fotosEvidencia: [],
                                      });
                                      setModalRegistroFinca(true);
                                    }}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                                      color: '#ffffff',
                                      border: 'none',
                                      borderRadius: '7px',
                                      padding: '4px 12px',
                                      fontSize: '11.5px',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                      boxShadow: '0 2px 6px rgba(16,185,129,0.3)',
                                    }}
                                  >
                                    <i className="fa-solid fa-plus-circle"></i> Agregar Litros
                                  </button>
                                )}
                              </div>

                              <span style={{ fontSize: '12px', color: '#94a3b8', display: 'block', marginTop: '2px' }}>
                                Productor: {f.propietario || f.propietarioNombre || 'No especificado'}
                                {f.promedioLitrosDiarios ? ` • Promedio diario: ~${f.promedioLitrosDiarios} Lts` : ''}
                              </span>
                            </div>

                            <div style={{ textAlign: 'right' }}>
                              <span style={{ fontSize: '15px', fontWeight: 700, color: '#94a3b8' }}>
                                0 Lts
                              </span>
                              <span style={{ fontSize: '11px', color: '#94a3b8', display: 'block', marginTop: '2px' }}>
                                Sin recolectar
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            ); })()}

            <div style={{ padding: '14px 24px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setModalTimelapse(false)} className="btn btn-outline" style={{ fontWeight: 700 }}>
                Cerrar Ventana
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: INICIAR NUEVO VIAJE — DATOS ARRIBA + RUTAS Y FINCAS GEMELOS (PORTAL) */}
      {/* ========================================================================= */}
      {modalIniciarViaje && createPortal(
        <div
          className="tzl-iv-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Iniciar Nuevo Viaje de Recolección"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalIniciarViaje(false);
          }}
        >
          <div className="tzl-iv-dialog">
            {/* ENCABEZADO EJECUTIVO CARBONO FLEET PRO */}
            <div className="tzl-af-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div className="tzl-af-header-icon">
                  <i className="fa-solid fa-truck-droplet"></i>
                </div>
                <div>
                  <h3 style={{ fontSize: '16.5px', fontWeight: 800, margin: 0, color: '#ffffff', letterSpacing: '-0.01em' }}>
                    Iniciar Nuevo Viaje de Recolección
                  </h3>
                  <span style={{ fontSize: '12px', color: '#94a3b8', display: 'block', marginTop: '2px' }}>
                    1. Asigna los datos del viaje · 2. Selecciona ruta(s) logística(s) · 3. Confirma las fincas del recorrido
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalIniciarViaje(false)}
                title="Cerrar"
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: '1px solid rgba(148, 163, 184, 0.24)',
                  width: '34px',
                  height: '34px',
                  borderRadius: '10px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '16px',
                  color: '#e2e8f0',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            {/* CUERPO REORDENADO: 1) DATOS DEL VIAJE ARRIBA + 2) RUTAS Y 3) FINCAS EN 2 COLUMNAS GEMELAS */}
            <form
              id="form-iniciar-viaje-v2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!formIniciar.camionId || formIniciar.camionId <= 0) {
                  toast.error('Seleccione un camión / cisterna');
                  return;
                }
                if (!formIniciar.choferId || formIniciar.choferId <= 0) {
                  toast.error('Seleccione el chofer responsable');
                  return;
                }
                iniciarMutation.mutate(formIniciar);
              }}
              className="tzl-iv-body"
            >
              {/* BLOQUE 1: DATOS DEL VIAJE (BARRA HORIZONTAL COMPACTA ARRIBA) */}
              <div className="tzl-iv-top-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ width: '22px', height: '22px', borderRadius: '6px', background: 'rgba(37, 99, 235, 0.14)', color: '#2563eb', fontSize: '11px', fontWeight: 900, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                      1
                    </span>
                    <strong style={{ fontSize: '12px', color: 'var(--iv-text)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Datos del Viaje
                    </strong>
                  </div>

                  {calculoCapacidadModal.capacidad > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 800,
                          color: calculoCapacidadModal.estado === 'EXCESO' ? '#d97706' : '#0284c7',
                        }}
                      >
                        {calculoCapacidadModal.estado === 'EXCESO' ? '⚠️ Sobrecarga:' : '🚛 Ocupación:'}{' '}
                        ~{calculoCapacidadModal.litrosEstimados.toLocaleString()} / {calculoCapacidadModal.capacidad.toLocaleString()} L ({calculoCapacidadModal.porcentajeLlenado}%)
                      </span>
                      <div style={{ width: '110px', height: '6px', background: 'var(--iv-border)', borderRadius: '999px', overflow: 'hidden' }}>
                        <div
                          style={{
                            height: '100%',
                            width: `${Math.min(calculoCapacidadModal.porcentajeLlenado, 100)}%`,
                            background: calculoCapacidadModal.estado === 'EXCESO' ? '#f59e0b' : calculoCapacidadModal.estado === 'BAJO' ? '#3b82f6' : '#10b981',
                            borderRadius: '999px',
                            transition: 'width 0.25s ease',
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="tzl-iv-top-grid">
                  <div>
                    <label style={{ display: 'block', fontWeight: 700, fontSize: '11.5px', color: 'var(--iv-text-sec)', marginBottom: '4px' }}>
                      Fecha Operativa *
                    </label>
                    <input
                      type="date"
                      value={formIniciar.fecha}
                      onChange={(e) => setFormIniciar({ ...formIniciar, fecha: e.target.value })}
                      className="form-input w-full"
                      required
                      style={{ height: '38px', borderRadius: '9px', fontSize: '12.5px' }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontWeight: 700, fontSize: '11.5px', color: 'var(--iv-text-sec)', marginBottom: '4px' }}>
                      Chofer Responsable *
                    </label>
                    <ChoferSelect
                      value={formIniciar.choferId}
                      onChange={(id) => setFormIniciar({ ...formIniciar, choferId: id })}
                      required
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontWeight: 700, fontSize: '11.5px', color: 'var(--iv-text-sec)', marginBottom: '4px' }}>
                      Camión / Cisterna *
                    </label>
                    <CamionSelect
                      value={formIniciar.camionId}
                      onChange={(id) => setFormIniciar({ ...formIniciar, camionId: id })}
                      required
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontWeight: 700, fontSize: '11.5px', color: 'var(--iv-text-sec)', marginBottom: '4px' }}>
                      Odómetro (Km)
                    </label>
                    <input
                      type="number"
                      value={formIniciar.odometroInicialKm}
                      onChange={(e) => setFormIniciar({ ...formIniciar, odometroInicialKm: e.target.value })}
                      className="form-input w-full"
                      placeholder="Opcional"
                      style={{ height: '38px', borderRadius: '9px', fontSize: '12.5px' }}
                    />
                  </div>
                </div>

                {/* Observaciones en una línea compacta */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--iv-muted)', whiteSpace: 'nowrap' }}>
                    <i className="fa-regular fa-comment-dots" style={{ marginRight: '5px' }}></i>Observación:
                  </span>
                  <input
                    type="text"
                    value={formIniciar.observaciones}
                    onChange={(e) => setFormIniciar({ ...formIniciar, observaciones: e.target.value })}
                    className="form-input w-full"
                    placeholder="Instrucciones o nota opcional para el chofer..."
                    style={{ height: '34px', borderRadius: '8px', fontSize: '12px' }}
                  />
                </div>
              </div>

              {/* BLOQUES 2 Y 3: DOS PANELES GEMELOS (RUTAS LOGÍSTICAS + FINCAS DEL VIAJE) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 flex-1 min-h-0">
                {/* PANEL 2 (5 cols): RUTA(S) LOGÍSTICA(S) — MISMO FORMATO LIMPIO QUE FINCAS DEL VIAJE */}
                {(() => {
                  const qRuta = busquedaRutaIniciar.toLowerCase().trim();
                  const rutasFiltradasModal = qRuta
                    ? rutasLogistica.filter((r: any) => String(r.nombre || '').toLowerCase().includes(qRuta))
                    : rutasLogistica;

                  return (
                    <div className="lg:col-span-5 tzl-iv-panel">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', paddingBottom: '9px', marginBottom: '9px', borderBottom: '1px solid var(--iv-border)', flexShrink: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ width: '22px', height: '22px', borderRadius: '6px', background: 'rgba(2, 132, 199, 0.14)', color: '#0284c7', fontSize: '11px', fontWeight: 900, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                            2
                          </span>
                          <div>
                            <strong style={{ fontSize: '12px', color: 'var(--iv-text)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                              Ruta(s) Logística(s)
                            </strong>
                            <span style={{ fontSize: '11px', color: 'var(--iv-muted)', display: 'block' }}>
                              Marca rutas o deja vacío para Modo Libre
                            </span>
                          </div>
                        </div>
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: 800,
                            color: formIniciar.rutasLogisticasIds.length > 0 ? '#1d4ed8' : 'var(--iv-muted)',
                            background: formIniciar.rutasLogisticasIds.length > 0 ? 'rgba(37, 99, 235, 0.12)' : 'var(--iv-surface-alt)',
                            padding: '4px 10px',
                            borderRadius: '999px',
                            border: formIniciar.rutasLogisticasIds.length > 0 ? '1px solid rgba(37, 99, 235, 0.35)' : '1px solid var(--iv-border)',
                            flexShrink: 0,
                          }}
                        >
                          {formIniciar.rutasLogisticasIds.length === 0
                            ? 'Modo Libre'
                            : `${formIniciar.rutasLogisticasIds.length} activa(s)`}
                        </span>
                      </div>

                      {/* Buscador + Limpiar (igual que Fincas) */}
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '9px', flexShrink: 0 }}>
                        <div style={{ position: 'relative', flex: 1 }}>
                          <i className="fa-solid fa-magnifying-glass" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8', fontSize: '12px' }}></i>
                          <input
                            type="text"
                            placeholder="Buscar ruta logística..."
                            value={busquedaRutaIniciar}
                            onChange={(e) => setBusquedaRutaIniciar(e.target.value)}
                            className="form-input w-full"
                            style={{ paddingLeft: '30px', height: '34px', fontSize: '12px', borderRadius: '8px' }}
                          />
                          {busquedaRutaIniciar && (
                            <button
                              type="button"
                              onClick={() => setBusquedaRutaIniciar('')}
                              style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: '12px' }}
                            >
                              <i className="fa-solid fa-xmark"></i>
                            </button>
                          )}
                        </div>
                        {formIniciar.rutasLogisticasIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setFormIniciar((prev) => ({ ...prev, rutasLogisticasIds: [], rutaLogisticaId: 0 }));
                              setFincasSeleccionadasIniciar([]);
                            }}
                            className="btn btn-outline"
                            style={{ fontSize: '11px', fontWeight: 700, padding: '0 9px', height: '34px', borderRadius: '8px', color: '#dc2626', borderColor: '#fecaca', flexShrink: 0 }}
                          >
                            <i className="fa-solid fa-trash-can mr-1"></i> Limpiar
                          </button>
                        )}
                      </div>

                      {/* Tarjetas de Rutas con Checkbox (idéntico a Fincas del Viaje) */}
                      <div className="tzl-iv-list-box" style={{ gridTemplateColumns: '1fr' }}>
                        {rutasFiltradasModal.length === 0 ? (
                          <div style={{ textAlign: 'center', padding: '28px 14px', color: 'var(--iv-muted)' }}>
                            <i className="fa-solid fa-route" style={{ fontSize: '22px', opacity: 0.4, marginBottom: '6px', display: 'block' }}></i>
                            <span style={{ fontSize: '12px', fontWeight: 600 }}>
                              {rutasLogistica.length === 0 ? 'No hay rutas registradas.' : 'Sin coincidencias para tu búsqueda.'}
                            </span>
                          </div>
                        ) : (
                          rutasFiltradasModal.map((r: any) => {
                            const isChecked = formIniciar.rutasLogisticasIds.includes(r.id);
                            const fincasDeEsta = fincas.filter((f) => f.rutaId === r.id);
                            const ltsEstimadosEsta = fincasDeEsta.reduce((acc, f) => acc + getPromedioFinca(f.id, f), 0);

                            return (
                              <div
                                key={r.id}
                                onClick={() => {
                                  const fincasDeEstaRuta = fincasDeEsta.map((f) => f.id);
                                  setFormIniciar((prev) => {
                                    const exists = prev.rutasLogisticasIds.includes(r.id);
                                    const newIds = exists
                                      ? prev.rutasLogisticasIds.filter((id) => id !== r.id)
                                      : [...prev.rutasLogisticasIds, r.id];

                                    setFincasSeleccionadasIniciar((fPrev) =>
                                      exists
                                        ? fPrev.filter((fid) => !fincasDeEstaRuta.includes(fid))
                                        : Array.from(new Set([...fPrev, ...fincasDeEstaRuta]))
                                    );

                                    return {
                                      ...prev,
                                      rutasLogisticasIds: newIds,
                                      rutaLogisticaId: newIds.length > 0 ? newIds[0] : 0,
                                    };
                                  });
                                }}
                                className={`tzl-iv-item-card ${isChecked ? 'is-route-active' : ''}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => {}}
                                  style={{ width: '16px', height: '16px', accentColor: '#2563eb', cursor: 'pointer', flexShrink: 0 }}
                                />
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                                    <span style={{ fontSize: '12.5px', fontWeight: isChecked ? 800 : 700, color: isChecked ? '#1d4ed8' : 'var(--iv-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                      {r.nombre}
                                    </span>
                                    <span
                                      style={{
                                        fontSize: '10.5px',
                                        fontWeight: 800,
                                        color: isChecked ? '#1d4ed8' : '#0284c7',
                                        background: isChecked ? 'rgba(37, 99, 235, 0.14)' : 'rgba(2, 132, 199, 0.12)',
                                        padding: '1px 6px',
                                        borderRadius: '5px',
                                        whiteSpace: 'nowrap',
                                        flexShrink: 0,
                                      }}
                                    >
                                      ~{ltsEstimadosEsta.toLocaleString()} L
                                    </span>
                                  </div>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '2px', fontSize: '10.5px', color: 'var(--iv-muted)' }}>
                                    <span>
                                      <i className="fa-solid fa-seedling" style={{ marginRight: '4px', fontSize: '9.5px' }}></i>
                                      {fincasDeEsta.length} finca{fincasDeEsta.length === 1 ? '' : 's'} asociada{fincasDeEsta.length === 1 ? '' : 's'}
                                    </span>
                                    {isChecked && (
                                      <span style={{ fontSize: '9.5px', fontWeight: 800, color: '#2563eb' }}>
                                        Seleccionada
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* PANEL 3 (7 cols): FINCAS DEL VIAJE */}
                <div className="lg:col-span-7 tzl-iv-panel">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', paddingBottom: '9px', marginBottom: '9px', borderBottom: '1px solid var(--iv-border)', flexShrink: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ width: '22px', height: '22px', borderRadius: '6px', background: 'rgba(16, 185, 129, 0.15)', color: '#059669', fontSize: '11px', fontWeight: 900, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                        3
                      </span>
                      <div>
                        <strong style={{ fontSize: '12px', color: 'var(--iv-text)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          Fincas del Viaje
                        </strong>
                        <span style={{ fontSize: '11px', color: 'var(--iv-muted)', display: 'block' }}>
                          Marca o desmarca paradas para este recorrido
                        </span>
                      </div>
                    </div>
                    <span style={{ fontSize: '11px', fontWeight: 800, color: '#059669', background: 'rgba(16, 185, 129, 0.14)', padding: '4px 10px', borderRadius: '999px', border: '1px solid rgba(16, 185, 129, 0.35)', flexShrink: 0 }}>
                      <i className="fa-solid fa-check mr-1"></i>
                      {fincasSeleccionadasIniciar.length} seleccionadas
                    </span>
                  </div>

                  {/* Buscador + Botones rápidos compactos */}
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '9px', flexShrink: 0 }}>
                    <div style={{ position: 'relative', flex: 1, minWidth: '160px' }}>
                      <i className="fa-solid fa-magnifying-glass" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8', fontSize: '12px' }}></i>
                      <input
                        type="text"
                        placeholder="Buscar finca o productor..."
                        value={busquedaFincaIniciar}
                        onChange={(e) => setBusquedaFincaIniciar(e.target.value)}
                        className="form-input w-full"
                        style={{ paddingLeft: '30px', height: '34px', fontSize: '12px', borderRadius: '8px' }}
                      />
                      {busquedaFincaIniciar && (
                        <button
                          type="button"
                          onClick={() => setBusquedaFincaIniciar('')}
                          style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: '12px' }}
                        >
                          <i className="fa-solid fa-xmark"></i>
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const idsVisibles = fincasModalIniciarDisponibles.map((f) => f.id);
                        setFincasSeleccionadasIniciar((prev) => Array.from(new Set([...prev, ...idsVisibles])));
                      }}
                      className="btn btn-outline"
                      style={{ fontSize: '11px', fontWeight: 700, padding: '0 9px', height: '34px', borderRadius: '8px', color: '#0284c7', borderColor: '#bae6fd' }}
                    >
                      <i className="fa-solid fa-check-double mr-1"></i> Marcar
                    </button>
                    <button
                      type="button"
                      onClick={() => setFincasSeleccionadasIniciar([])}
                      className="btn btn-outline"
                      style={{ fontSize: '11px', fontWeight: 700, padding: '0 9px', height: '34px', borderRadius: '8px', color: '#dc2626', borderColor: '#fecaca' }}
                    >
                      <i className="fa-solid fa-trash-can mr-1"></i> Limpiar
                    </button>
                    <button
                      type="button"
                      onClick={() => setMostrarTodasLasFincasIniciar(!mostrarTodasLasFincasIniciar)}
                      className="btn btn-outline"
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        padding: '0 9px',
                        height: '34px',
                        borderRadius: '8px',
                        background: mostrarTodasLasFincasIniciar ? 'rgba(37, 99, 235, 0.12)' : 'transparent',
                        color: mostrarTodasLasFincasIniciar ? '#2563eb' : 'var(--iv-text-sec)',
                        borderColor: mostrarTodasLasFincasIniciar ? 'rgba(37, 99, 235, 0.45)' : 'var(--iv-border-strong)',
                      }}
                    >
                      <i className={`fa-solid ${mostrarTodasLasFincasIniciar ? 'fa-filter-circle-xmark' : 'fa-list-check'} mr-1`}></i>
                      {mostrarTodasLasFincasIniciar ? 'Solo Ruta' : 'Catálogo'}
                    </button>
                  </div>

                  {/* Grid de Fincas con scroll propio */}
                  <div className="tzl-iv-list-box" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))' }}>
                    {fincasModalIniciarDisponibles.length === 0 ? (
                      <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '32px 16px', color: 'var(--iv-muted)' }}>
                        <i className="fa-solid fa-wheat-awn" style={{ fontSize: '24px', opacity: 0.4, marginBottom: '8px', display: 'block' }}></i>
                        <p style={{ margin: 0, fontSize: '12.5px', fontWeight: 600 }}>
                          {formIniciar.rutasLogisticasIds.length === 0 && !mostrarTodasLasFincasIniciar
                            ? 'Selecciona una ruta a la izquierda o presiona "Catálogo" para elegir fincas.'
                            : 'No se encontraron fincas con ese criterio de búsqueda.'}
                        </p>
                      </div>
                    ) : (
                      fincasModalIniciarDisponibles.map((f: any) => {
                        const isSelected = fincasSeleccionadasIniciar.includes(f.id);
                        const promLts = getPromedioFinca(f.id, f);
                        const rutaAsociada = rutasLogistica.find((r) => r.id === f.rutaId);

                        return (
                          <div
                            key={f.id}
                            onClick={() => {
                              setFincasSeleccionadasIniciar((prev) =>
                                isSelected ? prev.filter((id) => id !== f.id) : [...prev, f.id]
                              );
                            }}
                            className={`tzl-iv-item-card ${isSelected ? 'is-finca-active' : ''}`}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => {}}
                              style={{ width: '16px', height: '16px', accentColor: '#10b981', cursor: 'pointer', flexShrink: 0 }}
                            />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px' }}>
                                <span style={{ fontSize: '12.5px', fontWeight: isSelected ? 800 : 700, color: isSelected ? '#059669' : 'var(--iv-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {f.nombre}
                                </span>
                                <span style={{ fontSize: '10.5px', fontWeight: 800, color: isSelected ? '#059669' : '#0284c7', background: isSelected ? 'rgba(16, 185, 129, 0.16)' : 'rgba(2, 132, 199, 0.12)', padding: '1px 5px', borderRadius: '5px', whiteSpace: 'nowrap', flexShrink: 0 }}>
                                  ~{promLts.toLocaleString()} L
                                </span>
                              </div>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '2px', fontSize: '10.5px', color: 'var(--iv-muted)', gap: '4px' }}>
                                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {f.productorNombre || f.propietarioNombre || 'Productor'}
                                </span>
                                {rutaAsociada && (
                                  <span style={{ fontSize: '9.5px', color: 'var(--iv-text-sec)', background: 'var(--iv-surface-alt)', border: '1px solid var(--iv-border)', padding: '0 4px', borderRadius: '4px', flexShrink: 0 }}>
                                    {rutaAsociada.nombre}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </form>

            {/* FOOTER FIJO SIEMPRE VISIBLE */}
            <div className="tzl-iv-footer">
              <div style={{ fontSize: '12px', color: 'var(--iv-text-sec)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ color: '#2563eb', fontWeight: 800 }}>
                  {formIniciar.rutasLogisticasIds.length === 0 ? 'Modo Libre' : `${formIniciar.rutasLogisticasIds.length} ruta(s)`}
                </span>
                <span style={{ opacity: 0.4 }}>•</span>
                <strong style={{ color: '#059669' }}>{fincasSeleccionadasIniciar.length} finca(s)</strong>
                {calculoCapacidadModal.litrosEstimados > 0 && (
                  <>
                    <span style={{ opacity: 0.4 }}>•</span>
                    <span>~{calculoCapacidadModal.litrosEstimados.toLocaleString()} L estimados</span>
                  </>
                )}
              </div>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                <button
                  type="button"
                  onClick={() => setModalIniciarViaje(false)}
                  style={{
                    height: '38px',
                    padding: '0 16px',
                    borderRadius: '10px',
                    border: '1px solid var(--iv-border-strong)',
                    background: 'var(--iv-card-bg)',
                    color: 'var(--iv-text-sec)',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  form="form-iniciar-viaje-v2"
                  disabled={iniciarMutation.isPending}
                  style={{
                    height: '38px',
                    padding: '0 20px',
                    borderRadius: '10px',
                    background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                    border: 'none',
                    color: '#ffffff',
                    fontWeight: 800,
                    fontSize: '12.5px',
                    boxShadow: '0 4px 14px rgba(16, 185, 129, 0.32)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    cursor: iniciarMutation.isPending ? 'not-allowed' : 'pointer',
                    opacity: iniciarMutation.isPending ? 0.65 : 1,
                  }}
                >
                  {iniciarMutation.isPending ? (
                    <>
                      <i className="fa-solid fa-spinner fa-spin"></i> Iniciando...
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-circle-play"></i> Iniciar Viaje
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: REGISTRAR PARADA EN FINCA (PORTAL CENTRADO · CARBONO FLEET PRO)  */}
      {/* ========================================================================= */}
      {modalRegistroFinca && viajeActivo && createPortal(
        <div
          className="tzl-af-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Agregar Finca al Ticket #${viajeActivo.codigoTicket || viajeActivo.id}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalRegistroFinca(false);
          }}
        >
          <div className="tzl-af-dialog">
            {/* CABECERA EJECUTIVA CARBONO FLEET PRO */}
            <div className="tzl-af-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                <div className="tzl-af-header-icon">
                  <i className="fa-solid fa-cow"></i>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#ffffff', letterSpacing: '-0.01em' }}>
                      Agregar Finca al Ticket #{viajeActivo.codigoTicket || viajeActivo.id}
                    </h3>
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 800,
                        padding: '2px 8px',
                        borderRadius: '999px',
                        background: 'rgba(16, 185, 129, 0.2)',
                        color: '#6ee7b7',
                        border: '1px solid rgba(52, 211, 153, 0.35)',
                        textTransform: 'uppercase',
                        letterSpacing: '0.05em',
                      }}
                    >
                      {viajeActivo.estado || 'ABIERTO'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px', fontSize: '11.5px', color: '#cbd5e1', flexWrap: 'wrap' }}>
                    <span>
                      <i className="fa-solid fa-user-tie" style={{ color: '#38bdf8', marginRight: '5px' }}></i>
                      <strong style={{ color: '#f8fafc' }}>{viajeActivo.choferNombre || viajeActivo.nombreConductor || 'Conductor'}</strong>
                    </span>
                    <span style={{ opacity: 0.4 }}>•</span>
                    <span>
                      <i className="fa-solid fa-truck-moving" style={{ color: '#38bdf8', marginRight: '5px' }}></i>
                      {viajeActivo.camionPlaca || 'Cisterna'}
                    </span>
                    <span style={{ opacity: 0.4 }}>•</span>
                    <span>
                      <i className="fa-regular fa-calendar" style={{ color: '#34d399', marginRight: '5px' }}></i>
                      {viajeActivo.fecha
                        ? new Date(viajeActivo.fecha).toLocaleDateString('es-VE', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
                        : new Date().toLocaleDateString('es-VE')}
                    </span>
                    <span
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 700,
                        padding: '1px 7px',
                        borderRadius: '6px',
                        background: 'rgba(56, 189, 248, 0.16)',
                        color: '#bae6fd',
                        border: '1px solid rgba(56, 189, 248, 0.25)',
                      }}
                    >
                      Sem #{viajeActivo.cicloId || '-'}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalRegistroFinca(false)}
                title="Cerrar modal"
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '9px',
                  border: '1px solid rgba(148, 163, 184, 0.22)',
                  background: 'rgba(255, 255, 255, 0.06)',
                  color: '#cbd5e1',
                  fontSize: '18px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                &times;
              </button>
            </div>

            {/* BARRA COMPACTA DE RUTA LOGÍSTICA */}
            {(() => {
              const parsedRutasActivas = (() => {
                const obs = viajeActivo.observacion || '';
                const match = obs.match(/\[RUTAS:([^\]]+)\]/);
                if (match) {
                  return match[1].split(',').map((id: string) => Number(id.trim())).filter((x: number) => x > 0);
                }
                return viajeActivo.rutaLogisticaId ? [Number(viajeActivo.rutaLogisticaId)] : [];
              })();
              const tieneRuta = parsedRutasActivas.length > 0;
              const nombresRutas = parsedRutasActivas
                .map((id: number) => rutasLogistica.find((r) => r.id === id)?.nombre || `Ruta #${id}`)
                .join(', ');

              return (
                <div className="tzl-af-meta-bar">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                    <i
                      className={`fa-solid ${tieneRuta ? 'fa-route' : 'fa-compass'}`}
                      style={{ color: tieneRuta ? '#8b5cf6' : 'var(--af-muted)', fontSize: '13px' }}
                    ></i>
                    <span style={{ color: 'var(--af-text-sec)' }}>
                      <strong style={{ color: 'var(--af-text)' }}>Ruta Logística:</strong>{' '}
                      <span style={{ color: tieneRuta ? '#7c3aed' : 'var(--af-muted)', fontWeight: 700 }}>
                        {tieneRuta ? nombresRutas : 'LIBRE (Sin ruta asignada)'}
                      </span>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setModalRegistroFinca(false);
                      abrirModalAsignarRutas(viajeActivo);
                    }}
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 800,
                      color: '#4f46e5',
                      background: 'rgba(99, 102, 241, 0.12)',
                      border: '1px solid rgba(99, 102, 241, 0.3)',
                      padding: '4px 10px',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <i className="fa-solid fa-map-location-dot"></i>
                    <span>{tieneRuta ? 'Cambiar Rutas' : '+ Asignar Rutas'}</span>
                  </button>
                </div>
              );
            })()}

            {/* FORMULARIO */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!formFinca.fincaId || formFinca.fincaId <= 0) {
                  toast.error('Seleccione una finca ganadera');
                  return;
                }
                if (!formFinca.litros || Number(formFinca.litros) <= 0) {
                  toast.error('Ingrese una cantidad válida de litros');
                  return;
                }

                // REGLA: Si dos choferes tienen o intentan confirmar la misma finca y MISMO tipo de leche, se requiere confirmación explícita
                const fechaTarget = (viajeActivo.fecha ? viajeActivo.fecha.split('T')[0] : (formFinca.fecha || hoyStr));
                const tipoTarget = (formFinca.tipoLeche || 'VACA').toUpperCase();
                const fincaYaConfirmada = recolecciones.find((r) =>
                  Number(r.fincaId) === Number(formFinca.fincaId) &&
                  String((r as any).tipoLeche || (r as any).TipoLeche || 'VACA').toUpperCase() === tipoTarget &&
                  Number(r.litros || (r as any).Litros || 0) > 0 &&
                  (r.fecha || '').split('T')[0] === fechaTarget &&
                  Number(r.controlRutaId) !== Number(viajeActivo.id)
                );

                if (fincaYaConfirmada) {
                  const nombreChoferOtro = (fincaYaConfirmada as any).choferNombre || (fincaYaConfirmada as any).conductorNombre || (fincaYaConfirmada as any).usuarioNombre || `Chofer #${(fincaYaConfirmada as any).usuarioId || ''}`;
                  const litrosOtro = Number(fincaYaConfirmada.litros || (fincaYaConfirmada as any).Litros || 0);
                  const fincaObj = fincas.find((f) => f.id === Number(formFinca.fincaId));
                  const nombreFinca = fincaObj?.nombre || fincaYaConfirmada.fincaNombre || `Finca #${formFinca.fincaId}`;

                  const result = await Swal.fire({
                    title: 'Finca ya confirmada en otra ruta',
                    html: `
                      <div style="text-align: left; font-size: 13px; line-height: 1.6;">
                        <p>La finca <strong>${nombreFinca}</strong> ya tiene recolección confirmada hoy con otro camión / chofer:</p>
                        <div style="background: rgba(239,68,68,0.08); border: 1.5px solid rgba(239,68,68,0.3); border-radius: 10px; padding: 10px 14px; margin: 12px 0;">
                          <div><strong>Chofer:</strong> ${nombreChoferOtro}</div>
                          <div><strong>Ticket:</strong> #${fincaYaConfirmada.controlRutaId}</div>
                          <div><strong>Litros Confirmados:</strong> ${litrosOtro.toLocaleString()} Lts</div>
                        </div>
                        <p style="color: #dc2626; font-weight: 700; margin-bottom: 0;">
                          ¿Está seguro que desea confirmar y agregar litros a esta misma finca para este chofer?
                        </p>
                      </div>
                    `,
                    icon: 'warning',
                    showCancelButton: true,
                    confirmButtonColor: '#d97706',
                    cancelButtonColor: '#64748b',
                    confirmButtonText: 'Sí, confirmar y agregar',
                    cancelButtonText: 'Cancelar',
                  });

                  if (!result.isConfirmed) {
                    return;
                  }
                }

                guardarRecoleccionModalMutation.mutate(formFinca);
              }}
              style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}
            >
              <div className="tzl-af-body">
                {/* FILA 1: FINCA GANADERA (ANCHO COMPLETO) */}
                <div>
                  <label className="tzl-af-label">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <i className="fa-solid fa-location-dot" style={{ color: '#10b981' }}></i>
                      <span>Finca Ganadera *</span>
                    </span>
                    {formFinca.fincaId > 0 && fincas.find((f) => f.id === formFinca.fincaId)?.propietario && (
                      <span style={{ fontSize: '11px', color: 'var(--af-muted)', fontWeight: 600 }}>
                        Productor: <strong style={{ color: 'var(--af-text-sec)' }}>{fincas.find((f) => f.id === formFinca.fincaId)?.propietario}</strong>
                      </span>
                    )}
                  </label>
                  <FincaSelect
                    value={formFinca.fincaId}
                    rutaLogisticaId={viajeActivo.rutaLogisticaId}
                    rutasLogisticasIds={(() => {
                      const obs = viajeActivo.observacion || '';
                      const match = obs.match(/\[RUTAS:([^\]]+)\]/);
                      if (match) {
                        return match[1].split(',').map((id: string) => Number(id.trim())).filter((x: number) => x > 0);
                      }
                      return viajeActivo.rutaLogisticaId ? [Number(viajeActivo.rutaLogisticaId)] : [];
                    })()}
                    onChange={(id) => {
                      const fMatch = fincas.find((f) => f.id === id);
                      const paradasTicketAct = viajeActivo ? (fincasTicketsMap[viajeActivo.id] || []) : [];
                      const tiposUsados = paradasTicketAct
                        .filter((p: any) => Number(p.fincaId || p.FincaId) === Number(id) && Number(p.litros || p.Litros || 0) > 0)
                        .map((p: any) => String(p.tipoLeche || p.TipoLeche || 'VACA'));
                      const estadoTl = getEstadoTipoLecheEnTicket(fMatch, tiposUsados, { tieneModuloBufala: hasBufala });
                      setFormFinca({
                        ...formFinca,
                        fincaId: id,
                        tipoLeche: estadoTl.defaultTipo,
                      });
                    }}
                    required
                  />
                </div>

                {/* FILA 2: LITROS RECOLECTADOS + TIPO DE LECHE (2 COLUMNAS) */}
                {(() => {
                  const fSel = fincas.find((f) => Number(f.id) === Number(formFinca.fincaId));
                  const paradasTicketAct = viajeActivo ? (fincasTicketsMap[viajeActivo.id] || []) : [];
                  const tiposUsados = paradasTicketAct
                    .filter((p: any) => Number(p.fincaId || p.FincaId) === Number(formFinca.fincaId) && Number(p.litros || p.Litros || 0) > 0)
                    .map((p: any) => String(p.tipoLeche || p.TipoLeche || 'VACA'));
                  const permisosTl = getEstadoTipoLecheEnTicket(fSel, tiposUsados, { tieneModuloBufala: hasBufala });

                  return (
                    <div className={hasBufala ? 'tzl-af-grid-2' : ''}>
                      <div>
                        <label className="tzl-af-label">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <i className="fa-solid fa-droplet" style={{ color: '#0284c7' }}></i>
                            <span>Litros Recolectados *</span>
                          </span>
                        </label>
                        <div style={{ position: 'relative' }}>
                          <input
                            type="number"
                            value={formFinca.litros}
                            onChange={(e) => setFormFinca({ ...formFinca, litros: e.target.value })}
                            className="tzl-af-input"
                            style={{ paddingRight: '52px', fontSize: '18px', fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}
                            placeholder="Ej: 450"
                            min="1"
                            required
                            autoFocus
                          />
                          <span
                            style={{
                              position: 'absolute',
                              right: '14px',
                              top: '50%',
                              transform: 'translateY(-50%)',
                              fontSize: '11px',
                              fontWeight: 900,
                              color: 'var(--af-muted)',
                              pointerEvents: 'none',
                            }}
                          >
                            LTS
                          </span>
                        </div>
                      </div>

                      {hasBufala && (
                        <div>
                          <label className="tzl-af-label">
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                              <i className="fa-solid fa-cow" style={{ color: '#0ea5e9' }}></i>
                              <span>Tipo de Leche *</span>
                            </span>
                            {formFinca.fincaId > 0 && (
                              <span
                                title={permisosTl.etiquetaEstado}
                                style={{
                                  fontSize: '10px',
                                  fontWeight: 800,
                                  padding: '1px 7px',
                                  borderRadius: '999px',
                                  background: permisosTl.ambosRegistrados
                                    ? 'rgba(239,68,68,0.14)'
                                    : permisosTl.yaTieneVaca || permisosTl.yaTieneBufala
                                      ? 'rgba(245,158,11,0.15)'
                                      : 'rgba(148,163,184,0.16)',
                                  color: permisosTl.ambosRegistrados
                                    ? '#dc2626'
                                    : permisosTl.yaTieneVaca || permisosTl.yaTieneBufala
                                      ? '#b45309'
                                      : 'var(--af-muted)',
                                }}
                              >
                                {permisosTl.etiquetaEstado}
                              </span>
                            )}
                          </label>
                          {permisosTl.esDual ? (
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', height: '44px' }}>
                              <button
                                type="button"
                                disabled={!permisosTl.permiteVaca}
                                onClick={() => permisosTl.permiteVaca && setFormFinca({ ...formFinca, tipoLeche: 'VACA' })}
                                title={permisosTl.motivoBloqueoVaca}
                                style={{
                                  height: '100%',
                                  borderRadius: '11px',
                                  border: formFinca.tipoLeche === 'VACA' && permisosTl.permiteVaca ? '1.5px solid #0284c7' : '1.5px solid var(--af-border-strong)',
                                  background: formFinca.tipoLeche === 'VACA' && permisosTl.permiteVaca ? 'rgba(2, 132, 199, 0.12)' : 'var(--af-input-bg)',
                                  color: formFinca.tipoLeche === 'VACA' && permisosTl.permiteVaca ? '#0284c7' : 'var(--af-text-sec)',
                                  fontWeight: 800,
                                  fontSize: '12.5px',
                                  cursor: permisosTl.permiteVaca ? 'pointer' : 'not-allowed',
                                  opacity: permisosTl.permiteVaca ? 1 : 0.45,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: '6px',
                                }}
                              >
                                <span>🥛</span>
                                <span>Vaca</span>
                              </button>
                              <button
                                type="button"
                                disabled={!permisosTl.permiteBufala}
                                onClick={() => permisosTl.permiteBufala && setFormFinca({ ...formFinca, tipoLeche: 'BUFALA' })}
                                title={permisosTl.motivoBloqueoBufala}
                                style={{
                                  height: '100%',
                                  borderRadius: '11px',
                                  border: formFinca.tipoLeche === 'BUFALA' && permisosTl.permiteBufala ? '1.5px solid #7c3aed' : '1.5px solid var(--af-border-strong)',
                                  background: formFinca.tipoLeche === 'BUFALA' && permisosTl.permiteBufala ? 'rgba(124, 58, 237, 0.12)' : 'var(--af-input-bg)',
                                  color: formFinca.tipoLeche === 'BUFALA' && permisosTl.permiteBufala ? '#7c3aed' : 'var(--af-text-sec)',
                                  fontWeight: 800,
                                  fontSize: '12.5px',
                                  cursor: permisosTl.permiteBufala ? 'pointer' : 'not-allowed',
                                  opacity: permisosTl.permiteBufala ? 1 : 0.45,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: '6px',
                                }}
                              >
                                <span>🐃</span>
                                <span>Búfala</span>
                              </button>
                            </div>
                          ) : (
                            <div
                              style={{
                                height: '44px',
                                borderRadius: '11px',
                                border: permisosTl.defaultTipo === 'BUFALA' ? '1.5px solid rgba(124, 58, 237, 0.45)' : '1.5px solid rgba(2, 132, 199, 0.4)',
                                background: permisosTl.defaultTipo === 'BUFALA' ? 'rgba(124, 58, 237, 0.1)' : 'rgba(2, 132, 199, 0.09)',
                                color: permisosTl.defaultTipo === 'BUFALA' ? '#7c3aed' : '#0284c7',
                                fontWeight: 800,
                                fontSize: '12.5px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '7px',
                              }}
                            >
                              <i className="fa-solid fa-lock" style={{ fontSize: '11px', opacity: 0.75 }}></i>
                              <span>{permisosTl.defaultTipo === 'BUFALA' ? '🐃 Búfala (Fijo por finca)' : '🥛 Vaca (Fijo por finca)'}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* FILA 3: CALIDAD (LECHE ÁCIDA) + FOTO DEL RECIBO (2 COLUMNAS BALANCEADAS) */}
                <div className="tzl-af-grid-2">
                  {/* LECHE ÁCIDA */}
                  <div>
                    <span className="tzl-af-label">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <i className="fa-solid fa-flask" style={{ color: formFinca.esAcida ? '#ef4444' : '#64748b' }}></i>
                        <span>Calidad de la Leche</span>
                      </span>
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 800,
                          padding: '1px 7px',
                          borderRadius: '999px',
                          background: formFinca.esAcida ? 'rgba(239,68,68,0.16)' : 'rgba(16,185,129,0.14)',
                          color: formFinca.esAcida ? '#dc2626' : '#059669',
                        }}
                      >
                        {formFinca.esAcida ? 'ÁCIDA' : 'DULCE'}
                      </span>
                    </span>
                    <div
                      onClick={() => setFormFinca({ ...formFinca, esAcida: !formFinca.esAcida })}
                      className={`tzl-af-card-toggle ${formFinca.esAcida ? 'is-danger' : ''}`}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '12.5px', fontWeight: 800, color: formFinca.esAcida ? '#dc2626' : 'var(--af-text)' }}>
                          ¿Es Leche Ácida?
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--af-muted)', marginTop: '1px' }}>
                          Tarifa especial y recepción segregada
                        </div>
                      </div>
                      <label className="tzl-switch-label" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          role="switch"
                          aria-label="Marcar como leche ácida"
                          checked={formFinca.esAcida}
                          onChange={(e) => setFormFinca({ ...formFinca, esAcida: e.target.checked })}
                          className="tzl-switch-input tone-master"
                          style={formFinca.esAcida ? { background: '#ef4444' } : undefined}
                        />
                      </label>
                    </div>
                  </div>

                  {/* FOTO DEL RECIBO */}
                  <div>
                    <span className="tzl-af-label">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <i className="fa-solid fa-receipt" style={{ color: '#0284c7' }}></i>
                        <span>Foto del Recibo (Opcional)</span>
                      </span>
                      {formFinca.fotoComprobante && (
                        <span style={{ fontSize: '10px', fontWeight: 800, color: '#059669' }}>
                          <i className="fa-solid fa-check"></i> Adjunta
                        </span>
                      )}
                    </span>

                    <input
                      ref={fileInputComprobanteRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      style={{ display: 'none' }}
                      onChange={handleFotoComprobanteChange}
                    />

                    {formFinca.fotoComprobante ? (
                      <div
                        style={{
                          height: '54px',
                          borderRadius: '12px',
                          border: '1.5px solid rgba(14, 165, 233, 0.5)',
                          background: 'var(--af-surface-alt)',
                          padding: '6px 10px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '10px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                          <img
                            src={formFinca.fotoComprobante}
                            alt="Recibo"
                            style={{ width: '40px', height: '40px', borderRadius: '8px', objectFit: 'cover', flexShrink: 0 }}
                          />
                          <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--af-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            Recibo cargado
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                          <button
                            type="button"
                            onClick={() => setFotoReciboModal(formFinca.fotoComprobante)}
                            style={{
                              padding: '5px 9px',
                              borderRadius: '8px',
                              border: '1px solid var(--af-border-strong)',
                              background: 'var(--af-surface)',
                              color: 'var(--af-text)',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            <i className="fa-solid fa-eye"></i>
                          </button>
                          <button
                            type="button"
                            onClick={() => setFormFinca((prev) => ({ ...prev, fotoComprobante: '' }))}
                            style={{
                              padding: '5px 9px',
                              borderRadius: '8px',
                              border: '1px solid rgba(239,68,68,0.4)',
                              background: 'rgba(239,68,68,0.1)',
                              color: '#dc2626',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            <i className="fa-solid fa-trash-can"></i>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        onClick={() => fileInputComprobanteRef.current?.click()}
                        className="tzl-af-dropzone"
                      >
                        <i className="fa-solid fa-camera"></i>
                        <span>Adjuntar / Tomar Foto</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* FILA 4: OBSERVACIÓN OPERATIVA */}
                <div>
                  <label className="tzl-af-label">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <i className="fa-regular fa-comment-dots" style={{ color: 'var(--af-muted)' }}></i>
                      <span>Observación Operativa (Opcional)</span>
                    </span>
                  </label>
                  <input
                    type="text"
                    value={formFinca.observacion}
                    onChange={(e) => setFormFinca({ ...formFinca, observacion: e.target.value })}
                    className="tzl-af-input"
                    style={{ height: '40px', fontSize: '12.5px' }}
                    placeholder="Ej: Muestra tomada en caneca, recolección con retraso..."
                  />
                </div>

                {/* FILA 5: EVIDENCIAS Y ETIQUETAS RÁPIDAS */}
                <EvidenciasFincaSection
                  fotos={formFinca.fotosEvidencia}
                  onChange={(next) => setFormFinca((prev) => ({ ...prev, fotosEvidencia: next }))}
                  onPreview={(img) => setFotoReciboModal(img)}
                  observacionActual={formFinca.observacion}
                  onToggleEtiquetaObservacion={(tag) =>
                    setFormFinca((prev) => ({
                      ...prev,
                      observacion: toggleEtiquetaEnObservacion(prev.observacion, tag),
                    }))
                  }
                />
              </div>

              {/* PIE FIJO SIEMPRE VISIBLE */}
              <div className="tzl-af-footer">
                <div style={{ fontSize: '12px', color: 'var(--af-muted)', fontWeight: 700 }}>
                  {Number(formFinca.litros || 0) > 0 ? (
                    <span style={{ color: '#059669', fontWeight: 800 }}>
                      <i className="fa-solid fa-circle-check" style={{ marginRight: '5px' }}></i>
                      +{Number(formFinca.litros).toLocaleString('es-VE')} L · {formFinca.tipoLeche === 'BUFALA' ? 'Búfala' : 'Vaca'}
                      {formFinca.esAcida ? ' · Ácida' : ''}
                    </span>
                  ) : (
                    <span>Completa Finca y Litros para guardar</span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setModalRegistroFinca(false)}
                    style={{
                      height: '38px',
                      padding: '0 16px',
                      borderRadius: '10px',
                      border: '1px solid var(--af-border-strong)',
                      background: 'var(--af-surface)',
                      color: 'var(--af-text-sec)',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={guardarRecoleccionModalMutation.isPending}
                    style={{
                      height: '38px',
                      padding: '0 20px',
                      borderRadius: '10px',
                      border: 'none',
                      background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                      color: '#ffffff',
                      fontSize: '12.5px',
                      fontWeight: 800,
                      cursor: guardarRecoleccionModalMutation.isPending ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '7px',
                      boxShadow: '0 4px 14px rgba(16, 185, 129, 0.32)',
                      opacity: guardarRecoleccionModalMutation.isPending ? 0.65 : 1,
                    }}
                  >
                    <i className={`fa-solid ${guardarRecoleccionModalMutation.isPending ? 'fa-circle-notch fa-spin' : 'fa-check'}`}></i>
                    <span>{guardarRecoleccionModalMutation.isPending ? 'Guardando...' : 'Guardar Parada'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ========================================================================= */}
      {/* MODAL: ASIGNAR / MODIFICAR RUTAS LOGÍSTICAS AL TICKET ABIERTO              */}
      {/* ========================================================================= */}
      {modalAsignarRutas && ticketParaRutas && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1250, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', padding: '16px' }}>
          <div className="content-card" style={{ width: '100%', maxWidth: '620px', maxHeight: '92vh', overflowY: 'auto', padding: '24px', borderRadius: '16px', border: '1px solid #cbd5e1' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '14px', marginBottom: '16px', borderBottom: '1px solid #e2e8f0' }}>
              <div>
                <h3 style={{ fontSize: '17px', fontWeight: 800, margin: 0, color: '#0f172a' }}>
                  <i className="fa-solid fa-route" style={{ color: '#9333ea', marginRight: '8px' }}></i>
                  Asignar Rutas Logísticas al Ticket #{ticketParaRutas.id || ticketParaRutas.ticketId}
                </h3>
                <span style={{ fontSize: '12px', color: '#64748b' }}>
                  Seleccione una o varias rutas planificadas para vincularlas a este viaje en curso, o desmarque para Modo Libre.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalAsignarRutas(false);
                  setTicketParaRutas(null);
                }}
                style={{ background: 'none', border: 'none', fontSize: '18px', color: '#94a3b8', cursor: 'pointer' }}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            {/* RESUMEN DEL TICKET Y CHOFER */}
            <div style={{ padding: '12px 14px', background: '#f8fafc', border: '1.5px solid #e2e8f0', borderRadius: '12px', marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 800, color: '#1e293b' }}>
                  <i className="fa-solid fa-user-tie" style={{ color: '#3b82f6', marginRight: '6px' }}></i>
                  {ticketParaRutas.choferNombre || ticketParaRutas.chofer?.nombreCompleto || 'Chofer Responsable'}
                </div>
                <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                  <i className="fa-solid fa-truck" style={{ marginRight: '5px' }}></i>
                  {ticketParaRutas.camionPlaca || ticketParaRutas.camion?.placa || 'Cisterna'} • Capacidad: <strong>{(ticketParaRutas.capacidadCisterna || ticketParaRutas.camionCapacidad || 0).toLocaleString()} L</strong>
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <span style={{ fontSize: '11px', color: '#64748b', display: 'block' }}>Carga Actual en Cisterna:</span>
                <span style={{ fontSize: '14px', fontWeight: 900, color: '#2563eb' }}>
                  {(ticketParaRutas.litrosEnCamion || ticketParaRutas.totalLitros || ticketParaRutas.litrosRecogidos || 0).toLocaleString()} L
                </span>
              </div>
            </div>

            {/* SELECCIÓN MÚLTIPLE DE RUTAS */}
            <div className="form-group" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <label className="form-label" style={{ fontWeight: 800, margin: 0, color: '#0f172a', fontSize: '13px' }}>
                  <i className="fa-solid fa-map-location-dot" style={{ color: '#9333ea', marginRight: '6px' }}></i>
                  Rutas Logísticas Disponibles
                </label>
                <span style={{ fontSize: '11px', fontWeight: 700, color: rutasSeleccionadasTicket.length === 0 ? '#64748b' : '#9333ea' }}>
                  {rutasSeleccionadasTicket.length === 0 ? 'Modo Libre (Sin Ruta)' : `${rutasSeleccionadasTicket.length} seleccionada(s)`}
                </span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', padding: '12px', background: '#faf5ff', border: '1.5px solid #d8b4fe', borderRadius: '12px', maxHeight: '180px', overflowY: 'auto' }}>
                {rutasLogistica.length === 0 ? (
                  <span style={{ fontSize: '12px', color: '#94a3b8' }}>No hay rutas registradas en el sistema.</span>
                ) : (
                  rutasLogistica.map((r: any) => {
                    const isChecked = rutasSeleccionadasTicket.includes(r.id);
                    const fincasDeEsta = fincas.filter((f) => f.rutaId === r.id);
                    const ltsEstimadosEsta = fincasDeEsta.reduce((acc, f) => acc + getPromedioFinca(f.id, f), 0);

                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setRutasSeleccionadasTicket((prev) => {
                            if (prev.includes(r.id)) {
                              return prev.filter((id) => id !== r.id);
                            } else {
                              return [...prev, r.id];
                            }
                          });
                        }}
                        style={{
                          border: isChecked ? '1.5px solid #9333ea' : '1px solid #cbd5e1',
                          background: isChecked ? '#ffffff' : '#f8fafc',
                          color: isChecked ? '#7e22ce' : '#475569',
                          fontWeight: isChecked ? 800 : 600,
                          padding: '7px 12px',
                          borderRadius: '8px',
                          fontSize: '12px',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          boxShadow: isChecked ? '0 1px 3px rgba(147, 51, 234, 0.15)' : 'none',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <i className={`fa-${isChecked ? 'solid fa-check-circle' : 'regular fa-circle'}`} style={{ color: isChecked ? '#9333ea' : '#94a3b8' }}></i>
                        {r.nombre}
                        <span style={{ fontSize: '10.5px', opacity: 0.8, color: isChecked ? '#7e22ce' : '#64748b' }}>
                          (~{ltsEstimadosEsta.toLocaleString()} L • {fincasDeEsta.length} fincas)
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {rutasSeleccionadasTicket.length > 0 && (
                <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <button
                    type="button"
                    onClick={() => setRutasSeleccionadasTicket([])}
                    style={{ background: 'none', border: 'none', padding: '2px 0', fontSize: '11.5px', color: '#dc2626', fontWeight: 700, cursor: 'pointer' }}
                  >
                    <i className="fa-solid fa-xmark"></i> Desmarcar todas (Cambiar a Modo Libre)
                  </button>
                </div>
              )}
            </div>

            {/* DETALLE Y FINCAS QUE PERTENECEN A LAS RUTAS SELECCIONADAS */}
            {(() => {
              const fincasSeleccionadas = fincas.filter((f) => f.rutaId && rutasSeleccionadasTicket.includes(f.rutaId));
              const ltsTotalEstimado = fincasSeleccionadas.reduce((acc, f) => acc + getPromedioFinca(f.id, f), 0);
              const capCisterna = ticketParaRutas.capacidadCisterna || ticketParaRutas.camionCapacidad || 0;

              return (
                <div style={{ marginBottom: '18px', padding: '12px 14px', borderRadius: '12px', background: '#f1f5f9', border: '1px solid #cbd5e1' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 800, color: '#334155' }}>
                      <i className="fa-solid fa-list-check" style={{ color: '#0284c7', marginRight: '6px' }}></i>
                      Resumen del Itinerario Planificado:
                    </span>
                    <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#0f172a' }}>
                      {fincasSeleccionadas.length} Fincas • Est. {ltsTotalEstimado.toLocaleString()} L
                      {capCisterna > 0 && ` (${Math.round((ltsTotalEstimado / capCisterna) * 100)}% cisterna)`}
                    </span>
                  </div>
                  {fincasSeleccionadas.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', maxHeight: '100px', overflowY: 'auto', marginTop: '6px' }}>
                      {fincasSeleccionadas.map((f) => (
                        <span
                          key={f.id}
                          style={{
                            background: '#ffffff',
                            border: '1px solid #cbd5e1',
                            padding: '2px 8px',
                            borderRadius: '6px',
                            fontSize: '11px',
                            color: '#1e293b',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          <i className="fa-solid fa-location-dot" style={{ color: '#38bdf8', fontSize: '9px' }}></i>
                          {f.nombre}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: '11.5px', color: '#64748b', fontStyle: 'italic', marginTop: '4px' }}>
                      {rutasSeleccionadasTicket.length === 0
                        ? 'Al operar en Modo Libre, el chofer o supervisor puede registrar paradas en cualquier finca sin restricciones de ruta.'
                        : 'No se encontraron fincas asignadas a las rutas seleccionadas.'}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* BOTONES DE ACCIÓN */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', paddingTop: '14px', borderTop: '1px solid #e2e8f0' }}>
              <button
                type="button"
                onClick={() => {
                  setModalAsignarRutas(false);
                  setTicketParaRutas(null);
                }}
                className="btn btn-outline"
                style={{ padding: '8px 16px', fontSize: '12px', fontWeight: 700 }}
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={asignarRutasMutation.isPending}
                onClick={() => {
                  asignarRutasMutation.mutate({
                    ticketId: ticketParaRutas.id || ticketParaRutas.ticketId,
                    rutasIds: rutasSeleccionadasTicket,
                  });
                }}
                className="btn"
                style={{
                  background: 'linear-gradient(135deg, #9333ea 0%, #7e22ce 100%)',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '12.5px',
                  padding: '8px 20px',
                  borderRadius: '9px',
                  border: 'none',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  boxShadow: '0 2px 6px rgba(147, 51, 234, 0.25)',
                }}
              >
                {asignarRutasMutation.isPending ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i> Guardando Rutas...
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-check"></i>
                    {rutasSeleccionadasTicket.length > 0 ? 'Guardar y Asignar al Ticket' : 'Guardar (Dejar en Modo Libre)'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CARGA MASIVA DE TICKETS DESDE EXCEL (SUPER ADMIN)                  */}
      {/* ========================================================================= */}
      {modalExcelMasivo && (() => {
        const filasFiltradas = filasExcel.filter((f) => {
          if (filtroPreviewExcel === 'VALIDAS') return f.esValido && !f.esDuplicado;
          if (filtroPreviewExcel === 'DUPLICADAS') return f.esDuplicado;
          if (filtroPreviewExcel === 'ERRORES') return !f.esValido;
          return true;
        });

        const filasAProcesar = filasExcel.filter((f) => {
          if (!f.esValido) return false;
          if (omitirDuplicadosExcel && f.esDuplicado) return false;
          return true;
        });

        // Contar grupos de tickets a generar
        const ticketsMap = new Map<string, any>();
        filasAProcesar.forEach((f) => {
          const k = `${f.fecha}_${f.conductorId}`;
          if (!ticketsMap.has(k)) {
            ticketsMap.set(k, {
              fecha: f.fecha,
              conductorNombre: f.conductorNombre,
              camionPlaca: f.camionPlaca,
              paradas: 0,
              litros: 0,
            });
          }
          const t = ticketsMap.get(k)!;
          t.paradas += 1;
          t.litros += f.litros;
        });

        const ticketsACrearList = Array.from(ticketsMap.values());
        const totalLitrosAProcesar = filasAProcesar.reduce((acc, f) => acc + (f.litros || 0), 0);
        const totalLitrosVaca = filasAProcesar.filter((f) => f.tipoLeche !== 'BUFALA').reduce((acc, f) => acc + (f.litros || 0), 0);
        const totalLitrosBufala = filasAProcesar.filter((f) => f.tipoLeche === 'BUFALA').reduce((acc, f) => acc + (f.litros || 0), 0);
        const totalLitrosAcida = filasAProcesar.filter((f) => f.esAcida).reduce((acc, f) => acc + (f.litros || 0), 0);
        const cantDuplicadas = filasExcel.filter((f) => f.esDuplicado).length;
        const cantErrores = filasExcel.filter((f) => !f.esValido).length;
        const cantValidas = filasExcel.filter((f) => f.esValido && !f.esDuplicado).length;

        // Definición de columnas para DataTable (Regla #2)
        const columnasExcel: ColumnDef<any>[] = [
          {
            header: '#',
            accessorKey: 'index',
            cell: (row) => <span className="font-bold text-slate-500">{row.index}</span>,
          },
          {
            header: 'FECHA',
            accessorKey: 'fecha',
            cell: (row) => (
              <span className="font-mono font-bold text-slate-800 text-xs">
                {row.fecha || <span className="text-rose-600 font-bold">Sin fecha</span>}
              </span>
            ),
          },
          {
            header: 'FINCA',
            accessorKey: 'fincaNombre',
            cell: (row) => (
              <div style={{ minWidth: '230px', maxWidth: '300px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      color: row.fincaId > 0 ? '#475569' : '#dc2626',
                    }}
                    title={row.fincaRaw}
                  >
                    {row.fincaId > 0 ? (
                      <span className="truncate max-w-[150px] inline-block">Excel: <b>{row.fincaRaw}</b></span>
                    ) : (
                      <span className="truncate max-w-[150px] inline-block text-rose-600 font-extrabold">
                        ⚠️ Excel: "{row.fincaRaw}"
                      </span>
                    )}
                  </span>
                  {row.fincaId > 0 ? (
                    <span className="text-[10px] text-emerald-700 font-extrabold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                      ID #{row.fincaId}
                    </span>
                  ) : (
                    <span className="text-[10px] text-rose-700 font-extrabold bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200 animate-pulse">
                      Asignar Finca 👇
                    </span>
                  )}
                </div>
                <FincaSelect
                  value={row.fincaId > 0 ? row.fincaId : undefined}
                  onChange={(val, finca) => {
                    const fId = Number(val) || 0;
                    actualizarFincaFilaExcel(row.index, fId, finca);
                  }}
                  placeholder={row.fincaRaw ? `Asignar a "${row.fincaRaw}"...` : '-- Seleccionar Finca --'}
                  searchPlaceholder="Buscar finca en catálogo..."
                  dropDirection="auto"
                  style={{
                    fontSize: '11.5px',
                    borderColor: row.fincaId > 0 ? '#cbd5e1' : '#f87171',
                    background: row.fincaId > 0 ? '#ffffff' : '#fff1f2',
                  }}
                />
              </div>
            ),
          },
          {
            header: 'LITROS',
            accessorKey: 'litros',
            cell: (row) => (
              <span className="font-extrabold text-blue-700 text-xs">
                {(row.litros || 0).toLocaleString()} Lts
              </span>
            ),
          },
          {
            header: 'CONDUCTOR',
            accessorKey: 'conductorNombre',
            cell: (row) => (
              <div style={{ minWidth: '180px', maxWidth: '240px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: row.conductorId > 0 ? '#475569' : '#dc2626' }}>
                    {row.conductorId > 0 ? (
                      <span className="truncate max-w-[120px] inline-block">Excel: <b>{row.conductorRaw}</b></span>
                    ) : (
                      <span className="truncate max-w-[120px] inline-block text-rose-600 font-extrabold">
                        ⚠️ Excel: "{row.conductorRaw}"
                      </span>
                    )}
                  </span>
                  {row.conductorId > 0 && (
                    <span className="text-[10px] text-emerald-700 font-extrabold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                      ID #{row.conductorId}
                    </span>
                  )}
                </div>
                <ChoferSelect
                  value={row.conductorId > 0 ? row.conductorId : undefined}
                  onChange={(val, chofer) => {
                    const cId = Number(val) || 0;
                    actualizarConductorFilaExcel(row.index, cId, chofer?.nombreCompleto || chofer?.nombre);
                  }}
                  placeholder={row.conductorRaw ? `Asignar a "${row.conductorRaw}"...` : '-- Seleccionar Chofer --'}
                  searchPlaceholder="Buscar chofer..."
                  dropDirection="auto"
                  style={{
                    fontSize: '11.5px',
                    borderColor: row.conductorId > 0 ? '#cbd5e1' : '#f87171',
                    background: row.conductorId > 0 ? '#ffffff' : '#fff1f2',
                  }}
                />
              </div>
            ),
          },
          {
            header: 'CISTERNA ASOCIADA',
            accessorKey: 'camionPlaca',
            cell: (row) => (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-bold text-[11px] border border-slate-300">
                <i className="fa-solid fa-truck-moving text-sky-600"></i>
                {row.camionPlaca || 'S/P'}
              </span>
            ),
          },
          {
            header: 'CONDICIONES',
            accessorKey: 'esAcida',
            cell: (row) => (
              <div className="flex items-center gap-1.5 flex-wrap">
                {row.tipoLeche === 'BUFALA' ? (
                  <span className="px-2 py-0.5 rounded-md text-[10.5px] font-black bg-purple-100 text-purple-800 border border-purple-300 inline-flex items-center gap-1 shadow-xs">
                    🐃 BÚFALA
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-md text-[10.5px] font-black bg-blue-100 text-blue-800 border border-blue-300 inline-flex items-center gap-1 shadow-xs">
                    🐄 VACA
                  </span>
                )}
                {row.esAcida && (
                  <span className="px-2 py-0.5 rounded-md text-[10.5px] font-black bg-amber-100 text-amber-900 border border-amber-300 inline-flex items-center gap-1 shadow-xs animate-pulse">
                    🍋 ÁCIDA {row.precioLitroUSDAplicado ? `($${Number(row.precioLitroUSDAplicado).toFixed(4)})` : ''}
                  </span>
                )}
              </div>
            ),
          },
          {
            header: 'ESTADO / DIAGNÓSTICO',
            accessorKey: 'mensajeValidacion',
            cell: (row) => {
              if (!row.esValido) {
                return (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                    <i className="fa-solid fa-circle-xmark"></i> {row.mensajeValidacion || 'Dato inválido'}
                  </span>
                );
              }
              if (row.esDuplicado) {
                return (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                    <i className="fa-solid fa-triangle-exclamation"></i> {row.mensajeValidacion || 'Ya Registrada'}
                  </span>
                );
              }
              return (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                  <i className="fa-solid fa-circle-check"></i> Válida para crear
                </span>
              );
            },
          },
        ];

        return (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 2000,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(15, 23, 42, 0.75)',
              backdropFilter: 'blur(5px)',
              padding: '16px',
            }}
          >
            <div
              className="content-card"
              style={{
                maxWidth: '1150px',
                width: '98%',
                maxHeight: '94vh',
                display: 'flex',
                flexDirection: 'column',
                background: '#ffffff',
                borderRadius: '20px',
                border: '1px solid #cbd5e1',
                boxShadow: '0 25px 60px rgba(15,23,42,0.4)',
                padding: 0,
                overflow: 'hidden',
              }}
            >
              {/* Header */}
              <div
                style={{
                  padding: '18px 24px',
                  background: 'linear-gradient(135deg, #065f46 0%, #047857 50%, #059669 100%)',
                  color: '#ffffff',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '44px',
                      height: '44px',
                      borderRadius: '12px',
                      background: 'rgba(255,255,255,0.2)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '22px',
                    }}
                  >
                    <i className="fa-solid fa-file-excel"></i>
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 900, color: '#ffffff' }}>
                      Carga Masiva de Tickets desde Excel (Super Admin)
                    </h3>
                    <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#d1fae5' }}>
                      Lectura de planillas con validación previa de inconsistencias, detección de duplicados y asociación automática de cisterna
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalExcelMasivo(false)}
                  style={{
                    background: 'rgba(255,255,255,0.2)',
                    border: 'none',
                    borderRadius: '50%',
                    width: '34px',
                    height: '34px',
                    color: '#ffffff',
                    fontSize: '20px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  &times;
                </button>
              </div>

              {/* Modal Body */}
              <div style={{ padding: '20px 24px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {/* Zona de Carga y Descarga de Plantilla */}
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1.5px dashed #94a3b8',
                    borderRadius: '16px',
                    padding: '18px 22px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '16px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <i className="fa-solid fa-cloud-arrow-up text-emerald-600"></i>
                      <span>{archivoExcelNombre ? `Archivo cargado: ${archivoExcelNombre}` : 'Selecciona o arrastra el archivo Excel (.xlsx, .xls, .csv)'}</span>
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '4px' }}>
                      Columnas aceptadas: <b className="text-slate-800">FECHA</b>, <b className="text-slate-800">FINCA</b>, <b className="text-slate-800">LITROS</b>, <b className="text-slate-800">CONDUCTOR</b>, <b className="text-slate-800">OBSERVACION</b>, <b className="text-slate-800">ACIDA</b> (el orden no afecta; detecta 🐃 Búfala, 🐄 Vaca y 🍋 Ácida).
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                    <button
                      type="button"
                      onClick={descargarPlantillaExcel}
                      className="btn btn-outline"
                      style={{
                        padding: '8px 14px',
                        fontSize: '12px',
                        fontWeight: 800,
                        borderColor: '#cbd5e1',
                        color: '#047857',
                        background: '#ffffff',
                        borderRadius: '10px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        cursor: 'pointer',
                      }}
                    >
                      <i className="fa-solid fa-download"></i> Descargar Plantilla (.XLSX)
                    </button>

                    <label
                      className="btn btn-primary"
                      style={{
                        padding: '8px 16px',
                        fontSize: '12.5px',
                        fontWeight: 800,
                        background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
                        border: 'none',
                        color: '#ffffff',
                        borderRadius: '10px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        cursor: 'pointer',
                      }}
                    >
                      <i className="fa-solid fa-file-excel"></i>
                      <span>{archivoExcelNombre ? 'Cambiar Archivo' : 'Subir Excel'}</span>
                      <input
                        ref={fileInputExcelRef}
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) procesarArchivoExcel(file);
                        }}
                      />
                    </label>
                  </div>
                </div>

                {validandoExcel && (
                  <div style={{ padding: '30px', textAlign: 'center', color: '#047857' }}>
                    <i className="fa-solid fa-spinner fa-spin text-3xl mb-3"></i>
                    <div style={{ fontWeight: 800, fontSize: '15px' }}>Analizando y auditando planilla Excel...</div>
                    <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>
                      Validando fincas ganaderas, conductores, ciclos operativos y verificando posibles duplicados...
                    </div>
                  </div>
                )}

                {/* Panel de Validación y Diagnóstico previo */}
                {!validandoExcel && filasExcel.length > 0 && (
                  <>
                    {/* Banner de Diagnóstico */}
                    <div
                      style={{
                        padding: '14px 18px',
                        borderRadius: '14px',
                        background: cantErrores > 0 ? '#fef2f2' : cantDuplicadas > 0 ? '#fffbeb' : '#f0fdf4',
                        border: `1.5px solid ${cantErrores > 0 ? '#fca5a5' : cantDuplicadas > 0 ? '#fde68a' : '#86efac'}`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <i
                          className={`fa-solid ${
                            cantErrores > 0 ? 'fa-circle-xmark text-rose-600 text-xl' : cantDuplicadas > 0 ? 'fa-triangle-exclamation text-amber-600 text-xl' : 'fa-circle-check text-emerald-600 text-xl'
                          }`}
                        ></i>
                        <div>
                          <div
                            style={{
                              fontWeight: 900,
                              fontSize: '13.5px',
                              color: cantErrores > 0 ? '#991b1b' : cantDuplicadas > 0 ? '#92400e' : '#166534',
                            }}
                          >
                            {validacionExcel?.mensajeGeneral || (cantErrores === 0 ? 'Data 100% validada sin inconsistencias' : 'Se encontraron errores')}
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                            {cantErrores === 0
                              ? `Listo para generar ${ticketsACrearList.length} ticket(s) nuevo(s) con ${filasAProcesar.length} paradas en estado ABIERTO.`
                              : `Hay ${cantErrores} fila(s) con datos no reconocidos que no podrán procesarse.`}
                          </div>
                        </div>
                      </div>

                      {cantDuplicadas > 0 && (
                        <label
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            background: '#ffffff',
                            padding: '6px 12px',
                            borderRadius: '10px',
                            border: '1px solid #fde68a',
                            fontSize: '12px',
                            fontWeight: 800,
                            color: '#92400e',
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={omitirDuplicadosExcel}
                            onChange={(e) => setOmitirDuplicadosExcel(e.target.checked)}
                          />
                          <span>Omitir automáticamente {cantDuplicadas} registros ya existentes</span>
                        </label>
                      )}
                    </div>

                    {/* Tarjetas de Resumen */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
                      <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                        <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 700 }}>Total Filas Excel</div>
                        <div style={{ fontSize: '18px', fontWeight: 900, color: '#0f172a', marginTop: '2px' }}>{filasExcel.length}</div>
                      </div>

                      <div style={{ background: '#f0fdf4', padding: '12px 14px', borderRadius: '12px', border: '1px solid #bbf7d0' }}>
                        <div style={{ fontSize: '11px', color: '#166534', fontWeight: 700 }}>Tickets Nuevos</div>
                        <div style={{ fontSize: '18px', fontWeight: 900, color: '#15803d', marginTop: '2px' }}>
                          {ticketsACrearList.length} <span style={{ fontSize: '11px', fontWeight: 700 }}>(Abiertos)</span>
                        </div>
                      </div>

                      <div style={{ background: '#eff6ff', padding: '12px 14px', borderRadius: '12px', border: '1px solid #bfdbfe' }}>
                        <div style={{ fontSize: '11px', color: '#1e40af', fontWeight: 700 }}>Litros a Cargar</div>
                        <div style={{ fontSize: '18px', fontWeight: 900, color: '#1d4ed8', marginTop: '2px' }}>
                          {totalLitrosAProcesar.toLocaleString()} Lts
                        </div>
                      </div>

                      <div style={{ background: '#f5f3ff', padding: '12px 14px', borderRadius: '12px', border: '1px solid #ddd6fe' }}>
                        <div style={{ fontSize: '11px', color: '#6b21a8', fontWeight: 700 }}>🐃 Búfala / 🐄 Vaca</div>
                        <div style={{ fontSize: '12.5px', fontWeight: 900, color: '#581c87', marginTop: '4px' }}>
                          🐃 {totalLitrosBufala.toLocaleString()} L | 🐄 {totalLitrosVaca.toLocaleString()} L
                        </div>
                      </div>

                      {totalLitrosAcida > 0 && (
                        <div style={{ background: '#fffbeb', padding: '12px 14px', borderRadius: '12px', border: '1px solid #fde68a' }}>
                          <div style={{ fontSize: '11px', color: '#92400e', fontWeight: 700 }}>🍋 Leche Ácida</div>
                          <div style={{ fontSize: '17px', fontWeight: 900, color: '#b45309', marginTop: '2px' }}>
                            {totalLitrosAcida.toLocaleString()} Lts
                          </div>
                        </div>
                      )}

                      <div style={{ background: cantDuplicadas > 0 ? '#fffbeb' : '#f8fafc', padding: '12px 14px', borderRadius: '12px', border: `1px solid ${cantDuplicadas > 0 ? '#fde68a' : '#e2e8f0'}` }}>
                        <div style={{ fontSize: '11px', color: cantDuplicadas > 0 ? '#92400e' : '#64748b', fontWeight: 700 }}>Duplicados Detectados</div>
                        <div style={{ fontSize: '18px', fontWeight: 900, color: cantDuplicadas > 0 ? '#b45309' : '#64748b', marginTop: '2px' }}>
                          {cantDuplicadas} {omitirDuplicadosExcel && cantDuplicadas > 0 && <span style={{ fontSize: '10px', color: '#92400e' }}>(Se omitirán)</span>}
                        </div>
                      </div>
                    </div>

                    {/* Pestañas de Filtro para la Tabla */}
                    <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>
                      <button
                        type="button"
                        onClick={() => setFiltroPreviewExcel('TODAS')}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '8px',
                          fontSize: '12px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          background: filtroPreviewExcel === 'TODAS' ? '#0f172a' : '#f1f5f9',
                          color: filtroPreviewExcel === 'TODAS' ? '#ffffff' : '#475569',
                          border: 'none',
                        }}
                      >
                        Todas ({filasExcel.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFiltroPreviewExcel('VALIDAS')}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '8px',
                          fontSize: '12px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          background: filtroPreviewExcel === 'VALIDAS' ? '#15803d' : '#f1f5f9',
                          color: filtroPreviewExcel === 'VALIDAS' ? '#ffffff' : '#475569',
                          border: 'none',
                        }}
                      >
                        Válidas ({cantValidas})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFiltroPreviewExcel('DUPLICADAS')}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '8px',
                          fontSize: '12px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          background: filtroPreviewExcel === 'DUPLICADAS' ? '#b45309' : '#f1f5f9',
                          color: filtroPreviewExcel === 'DUPLICADAS' ? '#ffffff' : '#475569',
                          border: 'none',
                        }}
                      >
                        Duplicadas ({cantDuplicadas})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFiltroPreviewExcel('ERRORES')}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '8px',
                          fontSize: '12px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          background: filtroPreviewExcel === 'ERRORES' ? '#b91c1c' : '#f1f5f9',
                          color: filtroPreviewExcel === 'ERRORES' ? '#ffffff' : '#475569',
                          border: 'none',
                        }}
                      >
                        Con Errores ({cantErrores})
                      </button>
                    </div>

                    {/* Tabla de Preview con DataTable (Regla #2) */}
                    <div style={{ flex: 1, minHeight: '260px' }}>
                      <DataTable
                        data={filasFiltradas}
                        columns={columnasExcel}
                        exportFileName={`Prevalidacion_Excel_${hoyStr}`}
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Footer */}
              <div
                style={{
                  padding: '16px 24px',
                  background: '#f8fafc',
                  borderTop: '1px solid #e2e8f0',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <button
                  type="button"
                  onClick={() => setModalExcelMasivo(false)}
                  style={{
                    padding: '10px 18px',
                    borderRadius: '10px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#475569',
                    fontWeight: 800,
                    fontSize: '12.5px',
                    cursor: 'pointer',
                  }}
                >
                  Cancelar
                </button>

                <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                  {filasExcel.length > 0 && (
                    <button
                      type="button"
                      disabled={ejecutandoCargaExcel || filasAProcesar.length === 0}
                      onClick={ejecutarCargaMasivaExcel}
                      style={{
                        padding: '11px 24px',
                        borderRadius: '10px',
                        border: 'none',
                        background:
                          filasAProcesar.length > 0
                            ? 'linear-gradient(135deg, #059669 0%, #10b981 100%)'
                            : '#94a3b8',
                        color: '#ffffff',
                        fontWeight: 900,
                        fontSize: '13px',
                        cursor: filasAProcesar.length > 0 ? 'pointer' : 'not-allowed',
                        boxShadow: filasAProcesar.length > 0 ? '0 4px 14px rgba(16, 185, 129, 0.35)' : 'none',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                      }}
                    >
                      {ejecutandoCargaExcel ? (
                        <>
                          <i className="fa-solid fa-spinner fa-spin"></i> Generando Tickets...
                        </>
                      ) : (
                        <>
                          <i className="fa-solid fa-rocket"></i>
                          <span>Crear {ticketsACrearList.length} Tickets Nuevos ({totalLitrosAProcesar.toLocaleString()} Lts)</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* MODAL: CARGA MASIVA Y ESCANEO POR FOTO / IA (EXCLUSIVO SUPERADMIN)        */}
      {/* ========================================================================= */}
      {modalRutasMasivo && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 2000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(4px)',
            padding: '16px',
          }}
        >
          <div
            className="content-card"
            style={{
              maxWidth: '1040px',
              width: '95%',
              maxHeight: '92vh',
              display: 'flex',
              flexDirection: 'column',
              background: '#ffffff',
              color: '#1e293b',
              borderRadius: '16px',
              border: '1px solid #cbd5e1',
              overflow: 'hidden',
              boxShadow: '0 25px 60px rgba(15,23,42,0.35)',
              padding: 0,
            }}
          >
            {/* CABECERA */}
            <div
              style={{
                flexShrink: 0,
                background: 'linear-gradient(135deg, #1e1b4b, #3b82f6)',
                padding: '18px 24px',
                borderBottom: '1px solid #3b82f6',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: 'rgba(255,255,255,0.18)',
                    backdropFilter: 'blur(8px)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                  }}
                >
                  <i className="fa-solid fa-bolt" style={{ color: '#ffffff', fontSize: '22px' }}></i>
                </div>
                <div>
                  <h3 style={{ margin: 0, color: '#ffffff', fontWeight: 800, fontSize: '18px', letterSpacing: '-0.2px' }}>
                    Registro Masivo de Recolección en Rutas
                  </h3>
                  <p style={{ margin: '3px 0 0 0', color: '#dbeafe', fontSize: '12.5px' }}>
                    Carga rápida por lista continua o lectura automática por Foto/Planilla con IA (OCR)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  detenerCamara();
                  setModalRutasMasivo(false);
                }}
                style={{
                  color: '#ffffff',
                  opacity: 0.85,
                  background: 'transparent',
                  border: 'none',
                  fontSize: '28px',
                  cursor: 'pointer',
                  lineHeight: 1,
                }}
                onMouseOver={(e) => ((e.currentTarget as HTMLElement).style.opacity = '1')}
                onMouseOut={(e) => ((e.currentTarget as HTMLElement).style.opacity = '0.85')}
              >
                &times;
              </button>
            </div>

            {/* CUERPO DEL MODAL */}
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px', background: '#f8fafc' }}>
              {/* BANNER DE ASIGNACIÓN A TICKET */}
              <div
                style={{
                  background: '#eff6ff',
                  border: '1.5px solid #bfdbfe',
                  borderRadius: '10px',
                  padding: '10px 14px',
                  marginBottom: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '8px',
                  boxShadow: '0 1px 3px rgba(37,99,235,0.04)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <i className="fa-solid fa-ticket" style={{ color: '#2563eb', fontSize: '15px' }}></i>
                  <span style={{ fontSize: '12.5px', color: '#1e3a8a', fontWeight: 700 }}>Ticket de Viaje:</span>
                  <span
                    className="badge"
                    style={{
                      background: '#2563eb',
                      color: '#ffffff',
                      fontWeight: 800,
                      fontSize: '12px',
                      padding: '4px 10px',
                      borderRadius: '6px',
                    }}
                  >
                    {masivoControlRutaId ? `Ticket #${masivoControlRutaId}` : 'Auto-Apertura'}
                  </span>
                </div>
                <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 500 }}>
                  Las fincas se vincularán automáticamente al ticket correspondiente.
                </span>
              </div>

              {/* CABECERA DATOS GENERALES */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '14px',
                  background: '#ffffff',
                  padding: '12px 16px',
                  borderRadius: '10px',
                  marginBottom: '14px',
                  border: '1.5px solid #e2e8f0',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.02)',
                }}
              >
                <div>
                  <label
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      color: '#475569',
                      display: 'block',
                      marginBottom: '4px',
                      textTransform: 'uppercase',
                      letterSpacing: '0.5px',
                    }}
                  >
                    <i className="fa-solid fa-calendar-day" style={{ color: '#2563eb', marginRight: '4px' }}></i> FECHA DE RECOLECCIÓN *
                  </label>
                  <input
                    type="date"
                    className="form-input"
                    value={masivoFecha}
                    onChange={(e) => setMasivoFecha(e.target.value)}
                    style={{
                      height: '38px',
                      background: '#ffffff',
                      color: '#0f172a',
                      border: '1.5px solid #cbd5e1',
                      borderRadius: '7px',
                      fontWeight: 600,
                      fontSize: '13px',
                    }}
                  />
                </div>
                <div>
                  <label
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      color: '#475569',
                      display: 'block',
                      marginBottom: '4px',
                      textTransform: 'uppercase',
                      letterSpacing: '0.5px',
                    }}
                  >
                    <i className="fa-solid fa-user-tie" style={{ color: '#2563eb', marginRight: '4px' }}></i> CONDUCTOR *
                  </label>
                  <ChoferSelect
                    value={masivoConductorId || undefined}
                    onChange={(val) => {
                      setMasivoConductorId(Number(val) || 0);
                      setMasivoControlRutaId(null);
                    }}
                    placeholder="-- SELECCIONAR CONDUCTOR --"
                  />
                </div>
              </div>

              {/* SECCIÓN OCR / ESCANEO DE FOTO */}
              <div
                style={{
                  background: '#ffffff',
                  border: '1.5px dashed #93c5fd',
                  borderRadius: '10px',
                  padding: '10px 16px',
                  marginBottom: '14px',
                  boxShadow: '0 1px 3px rgba(37,99,235,0.03)',
                }}
              >
                {!camaraActiva && !isOcrLoading && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div
                        style={{
                          width: '34px',
                          height: '34px',
                          borderRadius: '8px',
                          background: '#eff6ff',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <i className="fa-solid fa-camera" style={{ fontSize: '16px', color: '#2563eb' }}></i>
                      </div>
                      <div>
                        <span style={{ fontSize: '13px', fontWeight: 800, color: '#1e293b' }}>
                          ¿Cargar por foto o planilla con IA (OCR)?
                        </span>
                        <span style={{ fontSize: '12px', color: '#64748b', marginLeft: '6px' }}>
                          Pre-llena la lista automáticamente.
                        </span>
                      </div>
                    </div>
                    <div style={{ display: 'inline-flex', gap: '8px', alignItems: 'center', flexShrink: 0 }}>
                      <input
                        type="file"
                        ref={fileInputMasivoRef}
                        accept="image/*"
                        style={{ display: 'none' }}
                        onChange={handleSubirArchivoFoto}
                      />
                      <button
                        type="button"
                        onClick={() => fileInputMasivoRef.current?.click()}
                        style={{
                          background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                          color: '#ffffff',
                          fontWeight: 700,
                          border: 'none',
                          padding: '7px 16px',
                          borderRadius: '7px',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '12.5px',
                          boxShadow: '0 2px 6px rgba(37,99,235,0.2)',
                        }}
                      >
                        <i className="fa-solid fa-upload"></i> Subir Imagen
                      </button>
                      <button
                        type="button"
                        onClick={iniciarCamara}
                        style={{
                          background: 'linear-gradient(135deg, #059669, #10b981)',
                          color: '#ffffff',
                          fontWeight: 700,
                          border: 'none',
                          padding: '7px 16px',
                          borderRadius: '7px',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '12.5px',
                          boxShadow: '0 2px 6px rgba(16,185,129,0.2)',
                        }}
                      >
                        <i className="fa-solid fa-video"></i> Activar Cámara
                      </button>
                    </div>
                  </div>
                )}

                {camaraActiva && (
                  <div style={{ padding: '6px 0' }}>
                    <div
                      style={{
                        position: 'relative',
                        width: '100%',
                        height: '280px',
                        maxHeight: '45vh',
                        background: '#000000',
                        borderRadius: '10px',
                        overflow: 'hidden',
                        border: '2px solid #10b981',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: '10px',
                      }}
                    >
                      <video
                        ref={videoWebcamRef}
                        autoPlay
                        playsInline
                        muted
                        style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#000000' }}
                      />
                      <canvas ref={canvasWebcamRef} style={{ display: 'none' }} />
                    </div>
                    <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={capturarFoto}
                        style={{
                          background: '#10b981',
                          color: '#ffffff',
                          fontWeight: 800,
                          fontSize: '13px',
                          padding: '8px 20px',
                          borderRadius: '7px',
                          border: 'none',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          boxShadow: '0 2px 6px rgba(16,185,129,0.3)',
                        }}
                      >
                        <i className="fa-solid fa-circle-dot"></i> Capturar Foto
                      </button>
                      <button
                        type="button"
                        onClick={cambiarCamara}
                        style={{
                          background: '#3b82f6',
                          color: '#ffffff',
                          fontWeight: 600,
                          fontSize: '12.5px',
                          padding: '8px 16px',
                          borderRadius: '7px',
                          border: 'none',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                        }}
                      >
                        <i className="fa-solid fa-camera-rotate"></i> Cambiar Cámara
                      </button>
                      <button
                        type="button"
                        onClick={detenerCamara}
                        style={{
                          background: '#64748b',
                          color: '#ffffff',
                          fontWeight: 600,
                          fontSize: '12.5px',
                          padding: '8px 16px',
                          borderRadius: '7px',
                          border: 'none',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                        }}
                      >
                        <i className="fa-solid fa-xmark"></i> Apagar Cámara
                      </button>
                    </div>
                  </div>
                )}

                {isOcrLoading && (
                  <div style={{ padding: '16px', textAlign: 'center' }}>
                    <i className="fa-solid fa-wand-magic-sparkles fa-spin" style={{ fontSize: '28px', color: '#2563eb', marginBottom: '8px' }}></i>
                    <div style={{ fontSize: '14px', fontWeight: 800, color: '#1e3a8a' }}>
                      Leyendo datos de la imagen con IA...
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>
                      Reconociendo nombres de fincas, litros y notas en la planilla
                    </div>
                  </div>
                )}
              </div>

              {/* ALERTA DE ÉXITO OCR */}
              {ocrMensaje && (
                <div
                  style={{
                    background: '#f0fdf4',
                    border: '1.5px solid #86efac',
                    borderRadius: '8px',
                    padding: '10px 14px',
                    marginBottom: '12px',
                    color: '#15803d',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <i className="fa-solid fa-circle-check" style={{ fontSize: '16px', color: '#16a34a' }}></i>
                    <span>{ocrMensaje}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOcrMensaje(null)}
                    style={{ background: 'none', border: 'none', color: '#15803d', cursor: 'pointer', fontSize: '16px' }}
                  >
                    &times;
                  </button>
                </div>
              )}

              {/* TABLA DINÁMICA DE FILAS */}
              <div style={{ marginBottom: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <i className="fa-solid fa-list-check" style={{ color: '#2563eb', fontSize: '15px' }}></i>
                    <h4 style={{ margin: 0, fontSize: '14.5px', fontWeight: 800, color: '#0f172a' }}>
                      Filas de Recolección ({masivoFilas.length})
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={agregarFilaMasiva}
                    style={{
                      fontWeight: 700,
                      background: 'linear-gradient(135deg, #2563eb, #3b82f6)',
                      border: 'none',
                      color: '#fff',
                      padding: '6px 16px',
                      borderRadius: '7px',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      fontSize: '12.5px',
                      boxShadow: '0 2px 6px rgba(37,99,235,0.2)',
                    }}
                  >
                    <i className="fa-solid fa-plus"></i> Agregar Finca
                  </button>
                </div>

                <div
                  style={{
                    maxHeight: '440px',
                    minHeight: '220px',
                    overflowY: 'auto',
                    border: '1.5px solid #cbd5e1',
                    borderRadius: '10px',
                    background: '#ffffff',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
                  }}
                >
                  <table style={{ width: '100%', margin: 0, borderCollapse: 'collapse', color: '#1e293b', fontSize: '13px', tableLayout: 'fixed' }}>
                    <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                      <tr
                        style={{
                          background: '#f1f5f9',
                          textAlign: 'left',
                          color: '#475569',
                          fontSize: '11px',
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          letterSpacing: '0.5px',
                          borderBottom: '2px solid #cbd5e1',
                        }}
                      >
                        <th style={{ padding: '10px 10px', width: '34%' }}>Finca / Ganadero *</th>
                        <th style={{ padding: '10px 6px', width: '17%', textAlign: 'center' }}>Tipo Leche</th>
                        <th style={{ padding: '10px 6px', width: '13%', textAlign: 'right' }}>Litros (L) *</th>
                        <th style={{ padding: '10px 4px', width: '11%', textAlign: 'center' }}>¿Ácida?</th>
                        <th style={{ padding: '10px 6px', width: '19%' }}>Comentarios / Obs.</th>
                        <th style={{ padding: '10px 4px', width: '6%', textAlign: 'center' }}>Quitar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {masivoFilas.map((fila, idx) => (
                        <tr
                          key={fila.idTemp || idx}
                          style={{
                            borderBottom: '1px solid #e2e8f0',
                            background: idx % 2 === 0 ? '#ffffff' : '#f8fafc',
                          }}
                        >
                          <td style={{ padding: '8px 10px', verticalAlign: 'middle' }}>
                            <div className={`masivo-finca-row-${idx}`}>
                              <FincaSelect
                                value={fila.fincaId || undefined}
                                onChange={(val) => {
                                  const fId = Number(val) || 0;
                                  actualizarFilaMasiva(idx, 'fincaId', fId);
                                  const fObj = fincas.find((f) => f.id === fId);
                                  if (fObj?.tipoLeche) {
                                    actualizarFilaMasiva(
                                      idx,
                                      'tipoLeche',
                                      fObj.tipoLeche.toUpperCase().includes('BUFAL') ? 'BUFALA' : 'VACA'
                                    );
                                  }
                                }}
                                placeholder="-- Seleccionar Finca --"
                              />
                            </div>
                          </td>
                          <td style={{ padding: '8px 6px', verticalAlign: 'middle', textAlign: 'center' }}>
                            <SearchableSelect
                              value={fila.tipoLeche}
                              onChange={(val) => actualizarFilaMasiva(idx, 'tipoLeche', String(val || 'VACA'))}
                              options={[
                                { value: 'VACA', label: '🥛 Vaca' },
                                ...(hasBufala ? [{ value: 'BUFALA', label: '🐃 Búfala' }] : []),
                              ]}
                              placeholder="Tipo..."
                            />
                          </td>
                          <td style={{ padding: '8px 6px', verticalAlign: 'middle' }}>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              className="form-input"
                              value={fila.litros}
                              onChange={(e) => actualizarFilaMasiva(idx, 'litros', e.target.value)}
                              placeholder="0"
                              style={{
                                width: '100%',
                                height: '36px',
                                textAlign: 'right',
                                fontWeight: 800,
                                fontSize: '13.5px',
                                borderRadius: '7px',
                                border: '1.5px solid #cbd5e1',
                                color: '#047857',
                              }}
                            />
                          </td>
                          <td style={{ padding: '8px 4px', verticalAlign: 'middle', textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              checked={fila.esAcida}
                              onChange={(e) => actualizarFilaMasiva(idx, 'esAcida', e.target.checked)}
                              style={{
                                width: '18px',
                                height: '18px',
                                cursor: 'pointer',
                                accentColor: '#dc2626',
                              }}
                              title="Marcar si es leche ácida o deteriorada"
                            />
                          </td>
                          <td style={{ padding: '8px 6px', verticalAlign: 'middle' }}>
                            <input
                              type="text"
                              className="form-input"
                              value={fila.observacion}
                              onChange={(e) => actualizarFilaMasiva(idx, 'observacion', e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Tab' && !e.shiftKey) {
                                  e.preventDefault();
                                  if (idx === masivoFilas.length - 1) {
                                    agregarFilaMasiva();
                                  }
                                  setTimeout(() => {
                                    const nextContainer = document.querySelector<HTMLElement>(`.masivo-finca-row-${idx + 1}`);
                                    if (nextContainer) {
                                      const focusable = nextContainer.querySelector<HTMLElement>('[tabindex="0"], button, input');
                                      if (focusable) {
                                        focusable.focus();
                                      }
                                    }
                                  }, 80);
                                }
                              }}
                              placeholder="Opcional... (Tab para nueva fila)"
                              style={{
                                width: '100%',
                                height: '36px',
                                fontSize: '12px',
                                borderRadius: '7px',
                                border: '1.5px solid #cbd5e1',
                              }}
                            />
                          </td>
                          <td style={{ padding: '8px 4px', verticalAlign: 'middle', textAlign: 'center' }}>
                            <button
                              type="button"
                              tabIndex={-1}
                              onClick={() => removerFilaMasiva(idx)}
                              style={{
                                background: '#fef2f2',
                                border: '1px solid #fecaca',
                                color: '#dc2626',
                                width: '32px',
                                height: '32px',
                                borderRadius: '7px',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                              title="Eliminar fila"
                            >
                              <i className="fa-solid fa-trash-can" style={{ fontSize: '13px' }}></i>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* RESUMEN TOTAL DE LITROS */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  background: '#ffffff',
                  padding: '10px 16px',
                  borderRadius: '10px',
                  border: '1.5px solid #e2e8f0',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.02)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <i className="fa-solid fa-calculator" style={{ color: '#2563eb', fontSize: '16px' }}></i>
                  <span style={{ fontSize: '12px', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                    Total de Litros en Lote:
                  </span>
                </div>
                <span style={{ fontSize: '20px', fontWeight: 900, color: '#059669' }}>
                  {totalLitrosMasivo.toLocaleString()} L
                </span>
              </div>

              {/* SECCIÓN: ENTREGA Y RECEPCIÓN DIRECTA (HOJA DE RUTA FÍSICA PARA CHOFERES SIN SMARTPHONE) */}
              <div
                style={{
                  background: '#ffffff',
                  border: masivoRegistrarEntrega ? '1.5px solid #10b981' : '1.5px solid #e2e8f0',
                  borderRadius: '10px',
                  marginTop: '12px',
                  padding: '12px 16px',
                  boxShadow: masivoRegistrarEntrega ? '0 4px 14px rgba(16,185,129,0.08)' : 'none',
                  transition: 'all 0.2s ease',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: masivoRegistrarEntrega ? '12px' : '0' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', margin: 0 }}>
                    <input
                      type="checkbox"
                      checked={masivoRegistrarEntrega}
                      onChange={(e) => setMasivoRegistrarEntrega(e.target.checked)}
                      style={{ width: '18px', height: '18px', accentColor: '#10b981', cursor: 'pointer' }}
                    />
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 800, color: masivoRegistrarEntrega ? '#065f46' : '#1e293b', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <i className="fa-solid fa-truck-ramp-box" style={{ color: '#10b981' }}></i>
                        Registrar también Entrega Final en Planta / Receptoría (Opcional)
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                        {masivoRegistrarEntrega
                          ? 'Se registrará la entrega directa a planta/receptoría cerrando el ciclo.'
                          : 'Recomendado: El ticket se creará activo en "Control Rutas & Camiones" con sus fincas para continuar el proceso normal de entrega y recepción.'}
                      </div>
                    </div>
                  </label>
                  {masivoRegistrarEntrega && (
                    <span
                      className="badge"
                      style={{
                        background: '#dcfce7',
                        color: '#15803d',
                        border: '1px solid #86efac',
                        fontWeight: 800,
                        fontSize: '11px',
                        padding: '4px 10px',
                        borderRadius: '6px',
                      }}
                    >
                      <i className="fa-solid fa-circle-check"></i> FLUJO COMPLETO ACTIVO
                    </span>
                  )}
                </div>

                {masivoRegistrarEntrega && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1.2fr 1fr 1fr',
                      gap: '12px',
                      paddingTop: '12px',
                      borderTop: '1px dashed #cbd5e1',
                    }}
                  >
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                        <i className="fa-solid fa-building" style={{ color: '#10b981', marginRight: '4px' }}></i> Receptoría / Planta Destino *
                      </label>
                      <CompaniaSelect
                        value={masivoCompaniaId}
                        onChange={(val) => setMasivoCompaniaId(Number(val || 0))}
                        placeholder="-- Seleccionar Receptoría / Planta --"
                      />
                    </div>

                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                        <i className="fa-solid fa-scale-balanced" style={{ color: '#10b981', marginRight: '4px' }}></i> Litros Recibidos en Planta *
                      </label>
                      <input
                        type="number"
                        className="form-input"
                        value={masivoLitrosRecibidos !== '' ? masivoLitrosRecibidos : (totalLitrosMasivo || '')}
                        onChange={(e) => setMasivoLitrosRecibidos(e.target.value === '' ? '' : Number(e.target.value))}
                        placeholder={String(totalLitrosMasivo || 0)}
                        style={{ height: '38px', borderRadius: '7px', fontWeight: 800, fontSize: '13.5px', border: '1.5px solid #cbd5e1', color: '#047857' }}
                      />
                      <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '3px' }}>
                        Pre-llenado con los {totalLitrosMasivo.toLocaleString()} L de fincas.
                      </div>
                    </div>

                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                        <i className="fa-solid fa-file-invoice" style={{ color: '#10b981', marginRight: '4px' }}></i> Ticket Romana / Comprobante
                      </label>
                      <input
                        type="text"
                        className="form-input"
                        value={masivoComprobantePesaje}
                        onChange={(e) => setMasivoComprobantePesaje(e.target.value)}
                        placeholder="Ej: Pesaje Romana #5820..."
                        style={{ height: '38px', borderRadius: '7px', fontSize: '12px', border: '1.5px solid #cbd5e1' }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* PIE DEL MODAL */}
            <div
              style={{
                flexShrink: 0,
                padding: '14px 20px',
                background: '#ffffff',
                borderTop: '1.5px solid #e2e8f0',
                display: 'flex',
                justifyContent: 'space-between',
                gap: '12px',
              }}
            >
              <button
                type="button"
                className="btn btn-secondary"
                onClick={limpiarTablaMasiva}
                style={{
                  background: '#f1f5f9',
                  color: '#475569',
                  border: '1.5px solid #cbd5e1',
                  padding: '9px 18px',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: '13px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className="fa-solid fa-eraser"></i> Limpiar Todo
              </button>
              <div style={{ display: 'flex', gap: '12px' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    detenerCamara();
                    setModalRutasMasivo(false);
                  }}
                  style={{
                    background: '#f1f5f9',
                    color: '#475569',
                    border: '1.5px solid #cbd5e1',
                    padding: '9px 20px',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    fontWeight: 700,
                    fontSize: '13px',
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => guardarMasivoMutation.mutate()}
                  disabled={guardarMasivoMutation.isPending}
                  style={{
                    background: 'linear-gradient(135deg, #059669, #10b981)',
                    border: 'none',
                    color: '#ffffff',
                    fontWeight: 800,
                    fontSize: '13.5px',
                    padding: '9px 24px',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    boxShadow: '0 4px 14px rgba(16,185,129,0.3)',
                  }}
                >
                  {guardarMasivoMutation.isPending ? (
                    <>
                      <i className="fa-solid fa-spinner fa-spin"></i> Guardando y Procesando...
                    </>
                  ) : (
                    <>
                      <i className={`fa-solid ${masivoRegistrarEntrega ? 'fa-check-double' : 'fa-floppy-disk'}`}></i>{' '}
                      {masivoRegistrarEntrega ? 'Guardar y Procesar Entrega' : 'Guardar Todos los Registros'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 4: EDITAR PARADA EN FINCA (DENTRO DEL TICKET ABIERTO)               */}
      {/* ========================================================================= */}
      {modalEditarRecoleccion && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 2000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(15, 23, 42, 0.75)',
            backdropFilter: 'blur(4px)',
            padding: '24px 16px',
            overflowY: 'auto',
          }}
        >
          <div
            className="w-full max-w-lg bg-white rounded-2xl border border-slate-300 shadow-2xl overflow-hidden flex flex-col my-auto"
            style={{ maxHeight: '92vh', position: 'relative' }}
          >
            {/* CABECERA */}
            <div
              className="p-5 flex items-center justify-between border-b border-white/10 shrink-0"
              style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 55%, #2563eb 100%)' }}
            >
              <div className="flex items-center gap-3.5">
                <div
                  className="w-11 h-11 rounded-xl flex items-center justify-center text-xl text-blue-400 shrink-0 shadow-xs"
                  style={{
                    background: 'rgba(37, 99, 235, 0.2)',
                    border: '1.5px solid rgba(96, 165, 250, 0.4)',
                  }}
                >
                  <i className="fa-solid fa-pen-to-square"></i>
                </div>
                <div>
                  <h3 className="m-0 text-base font-extrabold text-white">
                    Editar Parada de Finca
                  </h3>
                  <p className="m-0 text-xs text-blue-200 mt-0.5">
                    Modificación de litros y condiciones operativas en ticket abierto
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalEditarRecoleccion(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 text-2xl transition-colors cursor-pointer"
                title="Cerrar modal"
              >
                &times;
              </button>
            </div>

            {/* FORMULARIO EDITAR */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!formEditar.litros || Number(formEditar.litros) <= 0) {
                  toast.error('Ingrese una cantidad válida de litros');
                  return;
                }
                editarRecoleccionMutation.mutate(formEditar);
              }}
              className="flex flex-col flex-1 overflow-hidden"
            >
              <div className="p-5 md:p-6 overflow-y-auto space-y-4 flex-1">
                {/* INFORMACIÓN DE LA FINCA Y PROPIETARIO (SOLO INFORMATIVO - IMAGEN 3) */}
                <div
                  style={{
                    background: 'linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%)',
                    border: '1.5px solid #bae6fd',
                    borderRadius: '12px',
                    padding: '12px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                    <div
                      style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '10px',
                        background: '#0284c7',
                        color: '#ffffff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '18px',
                        flexShrink: 0,
                        boxShadow: '0 2px 6px rgba(2,132,199,0.3)',
                      }}
                    >
                      <i className="fa-solid fa-wheat-awn"></i>
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#0369a1', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                          Finca:
                        </span>
                        <strong style={{ fontSize: '13.5px', fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {formEditar.fincaNombre || (fincas.find((f: any) => f.id === formEditar.fincaId)?.nombre) || `Finca #${formEditar.fincaId}`}
                        </strong>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                        <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b' }}>
                          <i className="fa-solid fa-user" style={{ marginRight: '4px', fontSize: '9.5px' }}></i>Propietario:
                        </span>
                        <span style={{ fontSize: '12px', fontWeight: 600, color: '#334155', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {formEditar.propietarioNombre || (fincas.find((f: any) => f.id === formEditar.fincaId)?.propietario) || 'No especificado'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: '10px',
                      fontWeight: 800,
                      background: '#e0f2fe',
                      color: '#0369a1',
                      border: '1px solid #7dd3fc',
                      padding: '3px 8px',
                      borderRadius: '12px',
                      whiteSpace: 'nowrap',
                      textTransform: 'uppercase',
                      letterSpacing: '0.4px',
                      flexShrink: 0,
                    }}
                  >
                    <i className="fa-solid fa-circle-info" style={{ marginRight: '4px' }}></i>Solo Informativo
                  </span>
                </div>

                {/* 1. LITROS RECOLECTADOS & TIPO DE LECHE */}
                <div className={`grid ${hasBufala ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'} gap-3.5`}>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5 min-h-[22px] whitespace-nowrap">
                      <i className="fa-solid fa-faucet-drip text-blue-600"></i>
                      Litros Recolectados *
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        value={formEditar.litros || ''}
                        onChange={(e) => setFormEditar({ ...formEditar, litros: Number(e.target.value) })}
                        className="w-full h-11 pl-3 pr-12 rounded-xl border-[1.5px] border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-100 font-mono font-black text-lg text-slate-900 transition-all"
                        min="1"
                        required
                        autoFocus
                      />
                      <div className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-black text-slate-400 pointer-events-none">
                        LTS
                      </div>
                    </div>
                  </div>

                  {hasBufala && (() => {
                    const fSelEdit = fincas.find((f) => Number(f.id) === Number(formEditar.fincaId));
                    const paradasTicketEdit = viajeActivo ? (fincasTicketsMap[viajeActivo.id] || []) : [];
                    const tiposUsadosEdit = paradasTicketEdit
                      .filter(
                        (p: any) =>
                          Number(p.fincaId || p.FincaId) === Number(formEditar.fincaId) &&
                          Number(p.id || p.Id) !== Number((formEditar as any)?.id || 0) &&
                          Number(p.litros || p.Litros || 0) > 0
                      )
                      .map((p: any) => String(p.tipoLeche || p.TipoLeche || 'VACA'));
                    const permisosTlEdit = getEstadoTipoLecheEnTicket(fSelEdit, tiposUsadosEdit, {
                      tieneModuloBufala: hasBufala,
                      tipoActualEdicion: formEditar.tipoLeche === 'BUFALA' ? 'BUFALA' : 'VACA',
                    });
                    return (
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-800 flex items-center justify-between gap-1.5 min-h-[22px]">
                        <span className="flex items-center gap-1.5 whitespace-nowrap">
                          <i className="fa-solid fa-cow text-sky-600"></i>
                          Tipo de Leche *
                        </span>
                        {formEditar.fincaId > 0 && (
                          <span
                            title={permisosTlEdit.etiquetaEstado}
                            className="text-[10px] font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded whitespace-nowrap shrink-0"
                          >
                            {permisosTlEdit.etiquetaEstado}
                          </span>
                        )}
                      </label>
                      <div className="grid grid-cols-2 gap-2 h-11">
                        <button
                          type="button"
                          disabled={!permisosTlEdit.permiteVaca}
                          onClick={() => permisosTlEdit.permiteVaca && setFormEditar({ ...formEditar, tipoLeche: 'VACA' })}
                          title={permisosTlEdit.motivoBloqueoVaca}
                          className={`h-full rounded-xl border-[1.5px] font-bold text-xs flex items-center justify-center gap-1.5 transition-all ${
                            !permisosTlEdit.permiteVaca
                              ? 'bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed opacity-50'
                              : formEditar.tipoLeche === 'VACA'
                                ? 'bg-blue-50 border-blue-500 text-blue-800 shadow-2xs cursor-pointer'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer'
                          }`}
                        >
                          <span>🥛</span>
                          <span>Vaca</span>
                        </button>
                        <button
                          type="button"
                          disabled={!permisosTlEdit.permiteBufala}
                          onClick={() => permisosTlEdit.permiteBufala && setFormEditar({ ...formEditar, tipoLeche: 'BUFALA' })}
                          title={permisosTlEdit.motivoBloqueoBufala}
                          className={`h-full rounded-xl border-[1.5px] font-bold text-xs flex items-center justify-center gap-1.5 transition-all ${
                            !permisosTlEdit.permiteBufala
                              ? 'bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed opacity-50'
                              : formEditar.tipoLeche === 'BUFALA'
                                ? 'bg-purple-50 border-purple-500 text-purple-800 shadow-2xs cursor-pointer'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer'
                          }`}
                        >
                          <span>🐃</span>
                          <span>Búfala</span>
                        </button>
                      </div>
                    </div>
                    );
                  })()}
                </div>

                {/* 2. OPCIÓN ÁCIDA (Diferir Litros removido de captura en ruta) */}
                <div className="space-y-2.5 pt-1">
                  {/* ÁCIDA */}
                  <div
                    onClick={() => setFormEditar({ ...formEditar, esAcida: !formEditar.esAcida })}
                    className={`p-3.5 rounded-xl border-[1.5px] transition-all cursor-pointer select-none ${
                      formEditar.esAcida
                        ? 'bg-rose-50/90 border-rose-400 shadow-xs'
                        : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/50'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={formEditar.esAcida}
                        onChange={(e) => setFormEditar({ ...formEditar, esAcida: e.target.checked })}
                        onClick={(e) => e.stopPropagation()}
                        className="w-5 h-5 rounded border-slate-300 text-rose-600 focus:ring-rose-500 mt-0.5 cursor-pointer"
                      />
                      <div className="flex-1">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-black text-rose-950 flex items-center gap-1.5">
                            <i className="fa-solid fa-triangle-exclamation text-rose-600"></i>
                            ¿Es Leche Ácida / Deteriorada?
                          </span>
                          <span
                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md uppercase tracking-wider ${
                              formEditar.esAcida ? 'bg-rose-200 text-rose-900' : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {formEditar.esAcida ? 'Leche Ácida' : 'Leche Dulce'}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-slate-600 m-0 mt-1 leading-snug">
                          Aplica tarifa especial de leche ácida.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 3. OBSERVACIÓN / MOTIVO */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <i className="fa-regular fa-comment-dots text-slate-500"></i>
                    Observación o Justificación del Ajuste
                  </label>
                  <input
                    type="text"
                    value={formEditar.observacion}
                    onChange={(e) => setFormEditar({ ...formEditar, observacion: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border-[1.5px] border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-100 text-xs text-slate-800 transition-all placeholder:text-slate-400"
                    placeholder="Motivo del ajuste de litros..."
                  />
                </div>

                {/* 4. FOTO DEL RECIBO / COMPROBANTE EN FINCA (OPCIONAL) */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <i className="fa-solid fa-camera text-sky-600"></i>
                    Foto del Recibo / Comprobante en Finca (Opcional)
                  </label>
                  <div className="border border-dashed border-sky-300 rounded-xl p-3 bg-sky-50/50 flex flex-col items-center justify-center gap-2">
                    {formEditar.fotoComprobante ? (
                      <div className="flex items-center gap-3 w-full">
                        <img
                          src={formEditar.fotoComprobante}
                          alt="Recibo"
                          className="w-14 h-14 object-cover rounded-lg border border-slate-300 shadow-2xs"
                        />
                        <div className="flex-1 text-xs text-slate-600 truncate">
                          <span className="font-bold text-slate-800 block">Recibo Adjunto</span>
                          <span className="text-[11px] text-emerald-700">✓ Listo para guardar</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setFormEditar({ ...formEditar, fotoComprobante: '' })}
                          className="px-2.5 py-1 text-xs text-red-600 hover:bg-red-50 rounded-lg border border-red-200 cursor-pointer"
                        >
                          Quitar Foto
                        </button>
                      </div>
                    ) : (
                      <label className="cursor-pointer flex items-center gap-2 text-xs font-bold text-sky-700 hover:text-sky-800 py-1.5">
                        <i className="fa-solid fa-cloud-arrow-up text-sm"></i>
                        <span>Tomar o Adjuntar Foto del Recibo</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              const reader = new FileReader();
                              reader.onload = () => {
                                setFormEditar({ ...formEditar, fotoComprobante: reader.result as string });
                              };
                              reader.readAsDataURL(file);
                            }
                            e.target.value = '';
                          }}
                        />
                      </label>
                    )}
                  </div>
                </div>

                {/* 5. EVIDENCIAS / NOVEDADES EN FINCA (VARIAS FOTOS) */}
                <EvidenciasFincaSection
                  fotos={formEditar.fotosEvidencia}
                  onChange={(next) => setFormEditar((prev) => ({ ...prev, fotosEvidencia: next }))}
                  onPreview={(img) => setFotoReciboModal(img)}
                  observacionActual={formEditar.observacion}
                  onToggleEtiquetaObservacion={(tag) =>
                    setFormEditar((prev) => ({
                      ...prev,
                      observacion: toggleEtiquetaEnObservacion(prev.observacion, tag),
                    }))
                  }
                />
              </div>

              {/* PIE */}
              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-between items-center gap-2.5 shrink-0">
                <div>
                  {esAdminOSup && formEditar.id > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await Swal.fire({
                          title: '¿Limpiar información de recolección?',
                          html: `¿Deseas reiniciar los datos de recolección de esta finca?<br/><br/><div style="text-align: left; font-size: 13px; color: #cbd5e1; background: #1e293b; padding: 10px; border-radius: 8px;">
                            <p>✅ <b>La finca NO se eliminará</b> del ticket.</p>
                            <p>✅ Quedará marcada como <b>NO RECOGIDA (0 Litros)</b> para que el chofer pueda recolectarla mañana.</p>
                            <p>⚠️ Se eliminarán los litros registrados (${formEditar.litros} L), foto de comprobante y observaciones.</p>
                          </div>`,
                          icon: 'warning',
                          showCancelButton: true,
                          confirmButtonColor: '#2563eb',
                          cancelButtonColor: '#64748b',
                          confirmButtonText: '<i class="fa-solid fa-eraser"></i> Sí, Limpiar y Dejar Pendiente',
                          cancelButtonText: 'Cancelar',
                          background: '#0f172a',
                          color: '#ffffff',
                        });
                        if (res.isConfirmed) {
                          limpiarRecoleccionMutation.mutate({
                            rutaId: formEditar.id,
                            controlRutaId: viajeActivo?.id,
                          });
                          setModalEditarRecoleccion(false);
                        }
                      }}
                      className="px-3.5 py-2 rounded-xl text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                      title="Limpiar datos y marcar como NO RECOGIDA (0 Lts) en el ticket"
                    >
                      <i className="fa-solid fa-eraser"></i>
                      Limpiar Recolección (0 L)
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalEditarRecoleccion(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 transition-all cursor-pointer shadow-2xs"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={editarRecoleccionMutation.isPending}
                  className="px-5 py-2 rounded-xl text-xs font-extrabold text-white transition-all flex items-center gap-2 shadow-xs cursor-pointer disabled:opacity-50"
                  style={{ background: 'linear-gradient(135deg, #1d4ed8 0%, #2563eb 100%)' }}
                >
                  {editarRecoleccionMutation.isPending ? (
                    <>
                      <i className="fa-solid fa-circle-notch fa-spin text-xs"></i>
                      Guardando...
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-check"></i>
                      Guardar Ajuste
                    </>
                  )}
                </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* ========================================================================= */}
      {/* MODAL 5: ENVIAR A RECEPTORÍA (Image 1 Redesign)                           */}
      {/* ========================================================================= */}
      {modalEnviarReceptoria && viajeActivo && (() => {
        const fincasT = (fincasTicketsMap[viajeActivo.id] || []).filter(
          (f: any) => Number(f.litros || f.Litros || 0) > 0
        );
        const totalLts =
          fincasT.length > 0
            ? fincasT.reduce((a: number, f: any) => a + Number(f.litros || f.Litros || 0), 0)
            : Number((viajeActivo as any)._litrosRecogidos || viajeActivo.totalLitrosRecogidos || 0);
        const cantFincas = fincasT.length > 0 ? fincasT.length : ((viajeActivo as any).cantidadParadas || 0);
        const choferNom = viajeActivo.choferNombre || viajeActivo.nombreConductor || 'Sin asignar';

        return (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 1200,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(15, 23, 42, 0.72)',
              backdropFilter: 'blur(4px)',
              padding: '16px',
            }}
          >
            <div
              className="modal-custom-card"
              style={{
                width: '100%',
                maxWidth: '520px',
                borderRadius: '20px',
                overflow: 'hidden',
                padding: 0,
                border: '1px solid #e2e8f0',
                boxShadow: '0 25px 60px rgba(15, 23, 42, 0.4)',
                background: '#ffffff',
              }}
            >
              {/* Header Ejecutivo */}
              <div
                style={{
                  padding: '16px 22px',
                  background: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
                  color: '#ffffff',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '42px',
                      height: '42px',
                      borderRadius: '12px',
                      background: 'rgba(255, 255, 255, 0.18)',
                      border: '1px solid rgba(255, 255, 255, 0.28)',
                      color: '#ffffff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '18px',
                      flexShrink: 0,
                    }}
                  >
                    <i className="fa-solid fa-truck-fast"></i>
                  </div>
                  <div>
                    <h2 style={{ fontSize: '16.5px', fontWeight: 900, color: '#ffffff', margin: 0, lineHeight: 1.2 }}>
                      Enviar Viaje a Receptoría
                    </h2>
                    <p style={{ fontSize: '12px', color: '#fef3c7', margin: '3px 0 0 0', fontWeight: 600 }}>
                      Ticket #{viajeActivo.codigoTicket || viajeActivo.id} • {choferNom}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalEnviarReceptoria(false)}
                  title="Cerrar"
                  style={{
                    color: '#ffffff',
                    background: 'rgba(255, 255, 255, 0.16)',
                    border: '1px solid rgba(255, 255, 255, 0.25)',
                    width: '34px',
                    height: '34px',
                    borderRadius: '10px',
                    fontSize: '18px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  &times;
                </button>
              </div>

              <form
                style={{ display: 'flex', flexDirection: 'column' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (cantFincas <= 0 || totalLts <= 0) {
                    toast.error('No se puede enviar a Receptoría un ticket sin fincas ni litros asociados.');
                    return;
                  }
                  enviarReceptoriaMutation.mutate(viajeActivo.id);
                }}
              >
                <div style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: '16px', background: '#ffffff' }}>
                  {/* 3 Tarjetas Limpias de Resumen */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
                    <div
                      style={{
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        borderRadius: '12px',
                        padding: '12px',
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                        Ticket
                      </div>
                      <div style={{ fontSize: '15px', fontWeight: 900, color: '#1d4ed8', marginTop: '3px' }}>
                        #{viajeActivo.codigoTicket || viajeActivo.id}
                      </div>
                    </div>
                    <div
                      style={{
                        background: '#ecfdf5',
                        border: '1px solid #a7f3d0',
                        borderRadius: '12px',
                        padding: '12px',
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#047857', textTransform: 'uppercase' }}>
                        En Cisterna
                      </div>
                      <div style={{ fontSize: '16px', fontWeight: 900, color: '#059669', marginTop: '3px' }}>
                        {totalLts.toLocaleString('es-VE')} L
                      </div>
                    </div>
                    <div
                      style={{
                        background: '#eff6ff',
                        border: '1px solid #bfdbfe',
                        borderRadius: '12px',
                        padding: '12px',
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#1e40af', textTransform: 'uppercase' }}>
                        Fincas
                      </div>
                      <div style={{ fontSize: '16px', fontWeight: 900, color: '#1e3a8a', marginTop: '3px' }}>
                        {cantFincas}
                      </div>
                    </div>
                  </div>

                  {/* Aviso de flujo */}
                  <div
                    style={{
                      background: '#fffbeb',
                      border: '1px solid #fde68a',
                      borderRadius: '10px',
                      padding: '10px 12px',
                      fontSize: '12px',
                      color: '#92400e',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <i className="fa-solid fa-circle-info" style={{ color: '#d97706', fontSize: '14px' }}></i>
                    <span>El viaje pasará a <strong>En Receptoría</strong> para verificación de calidad y descarga en silos.</span>
                  </div>

                  {/* Nota de Despacho */}
                  <div>
                    <label style={{ fontSize: '12px', color: '#334155', marginBottom: '5px', display: 'block', fontWeight: 800 }}>
                      Nota de Despacho (Opcional)
                    </label>
                    <textarea
                      rows={2}
                      value={formReceptoria.observacion}
                      onChange={(e) => setFormReceptoria({ ...formReceptoria, observacion: e.target.value })}
                      className="form-input"
                      placeholder="Ej: Camión precintado, temperatura 4°C, novedad en ruta..."
                      style={{
                        fontSize: '13px',
                        width: '100%',
                        borderRadius: '10px',
                        border: '1.5px solid #cbd5e1',
                        padding: '10px 12px',
                        resize: 'none',
                      }}
                    />
                  </div>
                </div>

                {/* Footer Fijo */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'flex-end',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                    padding: '14px 22px',
                    background: '#f8fafc',
                    borderTop: '1px solid #e2e8f0',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setModalEnviarReceptoria(false)}
                    className="btn btn-outline"
                    style={{
                      height: '40px',
                      padding: '0 20px',
                      fontWeight: 700,
                      fontSize: '13px',
                      borderRadius: '10px',
                      border: '1px solid #cbd5e1',
                      background: '#ffffff',
                      color: '#334155',
                      cursor: 'pointer',
                    }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={enviarReceptoriaMutation.isPending}
                    className="btn btn-warning"
                    style={{
                      background: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
                      border: 'none',
                      fontWeight: 800,
                      fontSize: '13px',
                      padding: '0 22px',
                      height: '40px',
                      color: '#ffffff',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      borderRadius: '10px',
                      cursor: enviarReceptoriaMutation.isPending ? 'not-allowed' : 'pointer',
                      boxShadow: '0 6px 14px rgba(217, 119, 6, 0.28)',
                    }}
                  >
                    <i className={enviarReceptoriaMutation.isPending ? 'fa-solid fa-circle-notch fa-spin' : 'fa-solid fa-paper-plane'}></i>
                    {enviarReceptoriaMutation.isPending ? 'Enviando...' : 'Confirmar y Enviar'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* MODAL 6: DESPACHAR A COMPAÑÍA / PLANTA (1:1 V2_3_11_26 modalEntregaDirecta) */}
      {/* ========================================================================= */}
      {modalEnviarCompania && viajeActivo && (() => {
        const fincasT = fincasTicketsMap[viajeActivo.id] || [];
        const ltsFincasLive = fincasT.reduce((a: number, f: any) => a + Number(f.litros || f.Litros || f.litrosLeche || 0), 0);
        const totalCamion = ltsFincasLive > 0
          ? ltsFincasLive
          : Number((viajeActivo as any)._litrosRecogidos || viajeActivo.totalLitrosRecogidos || viajeActivo.totalLitrosFinca || 0);
        const yaAsignado = (viajeActivo as any)._litrosEntregados || viajeActivo.totalLitrosEntregados || 0;
        const faltante = Math.max(0, totalCamion - yaAsignado);
        const sumaFilas = filasEntregaDirecta.reduce((acc, f) => acc + (Number(f.litros) || 0), 0);
        const diferencia = (faltante > 0 ? faltante : totalCamion) - sumaFilas;

        const unificarLitros = () => {
          setFilasEntregaDirecta([
            {
              companiaId: filasEntregaDirecta[0]?.companiaId || (companias[0]?.id || 0),
              litros: faltante > 0 ? faltante : totalCamion,
              tipoLeche: 'VACA',
            },
          ]);
        };

        const agregarFila = () => {
          setFilasEntregaDirecta([
            ...filasEntregaDirecta,
            { companiaId: companias[0]?.id || 0, litros: '', tipoLeche: 'VACA' },
          ]);
        };

        const removerFila = (index: number) => {
          if (filasEntregaDirecta.length > 1) {
            setFilasEntregaDirecta(filasEntregaDirecta.filter((_, i) => i !== index));
          }
        };

        const actualizarFila = (index: number, campo: keyof FilaEntregaDirecta, valor: any) => {
          const nuevas = [...filasEntregaDirecta];
          nuevas[index] = { ...nuevas[index], [campo]: valor };
          setFilasEntregaDirecta(nuevas);
        };

        return (
          <div style={{ position: 'fixed', inset: 0, zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', padding: '16px' }}>
            <div className="content-card" style={{ maxWidth: '840px', width: '95%', maxHeight: '92vh', display: 'flex', flexDirection: 'column', background: '#ffffff', color: '#0f172a', borderRadius: '16px', border: '1px solid #e2e8f0', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)', overflow: 'hidden', padding: 0 }}>
              {/* Header gradiente verde esmeralda */}
              <div style={{ flexShrink: 0, background: 'linear-gradient(135deg, #065f46, #059669, #10b981)', color: '#ffffff', padding: '18px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                  <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: 'rgba(255, 255, 255, 0.2)', color: '#ffffff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px', boxShadow: '0 4px 10px rgba(0,0,0,0.1)' }}>
                    <i className="fa-solid fa-building-circle-check"></i>
                  </div>
                  <div>
                    <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#ffffff', letterSpacing: '-0.01em' }}>
                      Entrega Directa a Compañías / Receptoría
                    </h2>
                    <p style={{ margin: '2px 0 0 0', fontSize: '12.5px', color: '#d1fae5', fontWeight: 500 }}>
                      Despacho directo o distribuido a una o varias compañías y receptoría
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalEnviarCompania(false)}
                  style={{ color: '#ffffff', background: 'rgba(255,255,255,0.15)', border: 'none', width: '32px', height: '32px', borderRadius: '8px', fontSize: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', transition: 'all 0.2s ease' }}
                >
                  &times;
                </button>
              </div>

              <form
                style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (filasEntregaDirecta.length === 0) {
                    toast.error('Agregue al menos un destino');
                    return;
                  }
                  for (let i = 0; i < filasEntregaDirecta.length; i++) {
                    const fila = filasEntregaDirecta[i];
                    if (!fila.companiaId || Number(fila.companiaId) <= 0) {
                      toast.error(`Seleccione la compañía en el renglón #${i + 1}`);
                      return;
                    }
                    if (!fila.litros || Number(fila.litros) <= 0) {
                      toast.error(`Ingrese litros válidos en el renglón #${i + 1}`);
                      return;
                    }
                  }
                  enviarCompaniaMutation.mutate(viajeActivo.id);
                }}
              >
                <div style={{ padding: '22px', background: '#f8fafc', flex: 1, minHeight: 0, overflowY: 'auto' }}>
                  {/* Subtexto del ticket */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', padding: '0 4px' }}>
                    <span style={{ fontSize: '13px', color: '#334155', fontWeight: 700 }}>
                      <i className="fa-solid fa-ticket" style={{ color: '#059669', marginRight: '6px' }}></i>
                      Ticket #{viajeActivo.codigoTicket || viajeActivo.id} — Conductor: {viajeActivo.choferNombre || viajeActivo.nombreConductor} ({viajeActivo.camionPlaca || 'Cisterna'})
                    </span>
                  </div>

                  {/* 3 Tarjetas de Métricas del Ticket */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', marginBottom: '16px' }}>
                    <div style={{ background: '#ecfdf5', border: '1.5px solid #a7f3d0', borderBottomWidth: '3px', borderRadius: '10px', padding: '10px 12px', textAlign: 'center', boxShadow: '0 1px 3px rgba(0,0,0,0.02)' }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#065f46', textTransform: 'uppercase', letterSpacing: '0.02em', display: 'block' }}>
                        Total en Camión
                      </span>
                      <strong style={{ display: 'block', fontSize: '18px', fontWeight: 800, color: '#059669', marginTop: '2px' }}>
                        {totalCamion.toLocaleString()} Lts
                      </strong>
                    </div>

                    <div style={{ background: '#fdf4ff', border: '1.5px solid #f0abfc', borderBottomWidth: '3px', borderRadius: '10px', padding: '10px 12px', textAlign: 'center', boxShadow: '0 1px 3px rgba(0,0,0,0.02)' }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#86198f', textTransform: 'uppercase', letterSpacing: '0.02em', display: 'block' }}>
                        Ya Asignado
                      </span>
                      <strong style={{ display: 'block', fontSize: '18px', fontWeight: 800, color: '#9333ea', marginTop: '2px' }}>
                        {yaAsignado.toLocaleString()} Lts
                      </strong>
                    </div>

                    <div style={{ background: '#eff6ff', border: '1.5px solid #bfdbfe', borderBottomWidth: '3px', borderRadius: '10px', padding: '10px 12px', textAlign: 'center', boxShadow: '0 1px 3px rgba(0,0,0,0.02)' }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#1e40af', textTransform: 'uppercase', letterSpacing: '0.02em', display: 'block' }}>
                        Falta Asignar
                      </span>
                      <strong style={{ display: 'block', fontSize: '18px', fontWeight: 800, color: '#2563eb', marginTop: '2px' }}>
                        {faltante.toLocaleString()} Lts
                      </strong>
                    </div>
                  </div>

                  {/* SECCIÓN MULTI-COMPAÑÍAS */}
                  <div style={{ background: '#ffffff', border: '1.5px solid #e2e8f0', borderRadius: '12px', padding: '16px', marginBottom: '16px', boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                      <label style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <i className="fa-solid fa-building" style={{ color: '#059669' }}></i> Destinos y Litros a Entregar
                      </label>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={unificarLitros}
                          style={{ fontSize: '12px', padding: '6px 14px', border: '1.5px solid #c084fc', color: '#6b21a8', background: '#faf5ff', fontWeight: 700, borderRadius: '8px', display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', transition: 'all 0.2s ease' }}
                          title="Unificar todos los litros en un solo destino"
                        >
                          <i className="fa-solid fa-arrows-to-circle" style={{ color: '#9333ea' }}></i> Unificar Litros
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={agregarFila}
                          style={{ fontSize: '12px', padding: '6px 14px', border: '1.5px solid #a7f3d0', color: '#065f46', background: '#ecfdf5', fontWeight: 700, borderRadius: '8px', display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', transition: 'all 0.2s ease' }}
                        >
                          <i className="fa-solid fa-plus-circle" style={{ color: '#059669' }}></i> + Añadir Destino / Compañía
                        </button>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 140px 130px 40px', gap: '10px', padding: '0 12px 6px 12px', fontSize: '11px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                      <span>Destino / Compañía / Receptoría</span>
                      <span>Tipo de Leche</span>
                      <span style={{ textAlign: 'right', paddingRight: '14px' }}>Litros</span>
                      <span></span>
                    </div>

                    {/* Filas dinámicas */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {filasEntregaDirecta.map((fila, idx) => (
                        <div key={idx} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 140px 130px 40px', gap: '10px', alignItems: 'flex-end' }}>
                          <div style={{ minWidth: 0 }}>
                            {fila.origenServicio && (
                              <div style={{ marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                {fila.origenServicio === 'TRANSPORTE' && (
                                  <span style={{ fontSize: '10px', fontWeight: 800, color: '#7e22ce', background: '#faf5ff', border: '1px solid #d8b4fe', padding: '1px 6px', borderRadius: '4px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                    <i className="fa-solid fa-truck"></i> SERVICIO TRANSPORTE {fila.origenFincasCount ? `(${fila.origenFincasCount} finca${fila.origenFincasCount > 1 ? 's' : ''})` : ''}
                                  </span>
                                )}
                                {fila.origenServicio === 'ACIDA' && (
                                  <span style={{ fontSize: '10px', fontWeight: 800, color: '#b91c1c', background: '#fef2f2', border: '1px solid #fca5a5', padding: '1px 6px', borderRadius: '4px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                    <i className="fa-solid fa-flask"></i> LECHE ÁCIDA SEPARADA
                                  </span>
                                )}
                                {fila.origenServicio === 'RUTA' && (
                                  <span style={{ fontSize: '10px', fontWeight: 800, color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe', padding: '1px 6px', borderRadius: '4px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                    <i className="fa-solid fa-road"></i> SERVICIO RUTA {fila.origenFincasCount ? `(${fila.origenFincasCount} finca${fila.origenFincasCount > 1 ? 's' : ''})` : ''}
                                  </span>
                                )}
                              </div>
                            )}
                            <CompaniaSelect
                              value={fila.companiaId}
                              onChange={(val) => actualizarFila(idx, 'companiaId', val)}
                              placeholder="-- Seleccionar Compañía --"
                            />
                          </div>
                          <div>
                            <SearchableSelect
                              value={fila.tipoLeche}
                              onChange={(val) => actualizarFila(idx, 'tipoLeche', String(val || 'VACA'))}
                              options={[
                                { value: 'VACA', label: '🥛 Vaca' },
                                ...(hasBufala ? [{ value: 'BUFALA', label: '🐃 Búfala' }] : []),
                                { value: 'ACIDA', label: '🍋 Ácida' },
                                ...(hasBufala ? [{ value: 'BUFALA_ACIDA', label: '🍋🐃 Búfala Ácida' }] : []),
                              ]}
                              placeholder="Tipo..."
                            />
                          </div>
                          <div style={{ position: 'relative' }}>
                            <input
                              type="number"
                              value={fila.litros}
                              onChange={(e) => actualizarFila(idx, 'litros', e.target.value === '' ? '' : Number(e.target.value))}
                              className="form-input"
                              placeholder="0"
                              min="1"
                              step="1"
                              required
                              style={{ height: '40px', fontSize: '14px', fontWeight: 800, textAlign: 'right', paddingRight: '36px', color: '#059669' }}
                            />
                            <span style={{ position: 'absolute', right: '10px', top: '10px', fontSize: '12px', fontWeight: 700, color: '#64748b', pointerEvents: 'none' }}>
                              Lts
                            </span>
                          </div>
                          <div>
                            {filasEntregaDirecta.length > 1 ? (
                              <button
                                type="button"
                                onClick={() => removerFila(idx)}
                                style={{ width: '40px', height: '40px', borderRadius: '8px', border: '1px solid #fee2e2', background: '#fef2f2', color: '#ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', transition: 'all 0.15s ease' }}
                                title="Eliminar este destino"
                              >
                                <i className="fa-solid fa-trash-can"></i>
                              </button>
                            ) : (
                              <div style={{ width: '40px', height: '40px' }}></div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Balance Volumétrico Live */}
                  <div
                    style={{
                      padding: '12px 16px',
                      borderRadius: '10px',
                      marginBottom: '16px',
                      textAlign: 'center',
                      background: diferencia === 0 ? '#f0fdf4' : diferencia > 0 ? '#eff6ff' : '#fef2f2',
                      border: `1.5px solid ${diferencia === 0 ? '#86efac' : diferencia > 0 ? '#93c5fd' : '#fca5a5'}`,
                    }}
                  >
                    <div style={{ fontSize: '16px', fontWeight: 800, color: diferencia === 0 ? '#15803d' : diferencia > 0 ? '#1d4ed8' : '#b91c1c' }}>
                      {diferencia === 0
                        ? '✅ Total Distribuido con Precisión Exacta'
                        : diferencia > 0
                        ? `ℹ️ Faltan ${diferencia.toLocaleString()} Lts por asignar del tanque`
                        : `⚠️ Exceso de ${Math.abs(diferencia).toLocaleString()} Lts sobre el volumen disponible`}
                    </div>
                    <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#64748b' }}>
                      Suma actual a despachar: {sumaFilas.toLocaleString()} Lts de {faltante > 0 ? faltante.toLocaleString() : totalCamion.toLocaleString()} Lts disponibles
                    </span>
                  </div>

                  {/* Observaciones */}
                  <div>
                    <label style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '5px', display: 'block' }}>
                      <i className="fa-solid fa-comment-dots" style={{ color: '#64748b', marginRight: '4px' }}></i>
                      Observación / Ticket de Pesaje Planta (Opcional)
                    </label>
                    <input
                      type="text"
                      value={obsEntregaDirecta}
                      onChange={(e) => setObsEntregaDirecta(e.target.value)}
                      className="form-input"
                      placeholder="Ej: Ticket #5829, recibido por Ing. Romero..."
                      style={{ height: '42px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '13px', background: '#ffffff', color: '#0f172a', width: '100%' }}
                    />
                  </div>
                </div>

                <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap', gap: '10px', padding: '14px 22px', background: '#ffffff', borderTop: '1px solid #e2e8f0', borderRadius: '0 0 16px 16px' }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setModalEnviarCompania(false)}
                    style={{ height: '40px', padding: '0 18px', borderRadius: '8px', fontWeight: 600, borderColor: '#cbd5e1', color: '#475569' }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={enviarCompaniaMutation.isPending}
                    className="btn btn-success"
                    style={{ background: 'linear-gradient(135deg, #059669, #10b981)', border: 'none', fontWeight: 700, padding: '0 22px', height: '40px', borderRadius: '8px', color: '#ffffff', display: 'inline-flex', alignItems: 'center', gap: '8px', boxShadow: '0 4px 12px rgba(16,185,129,0.3)', cursor: 'pointer' }}
                  >
                    <i className="fa-solid fa-check-circle"></i> {enviarCompaniaMutation.isPending ? 'Registrando...' : 'Registrar Entrega'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* MODAL 7: TRASPASO DE LECHE A OTRO CHOFER (1:1 V2_3_11_26 modalTraspasoLeche) */}
      {/* ========================================================================= */}
      {modalTraspaso && viajeActivo && (() => {
        const fincasT = fincasTicketsMap[viajeActivo.id] || [];
        const ltsFincasLive = fincasT.reduce((a: number, f: any) => a + Number(f.litros || f.Litros || f.litrosLeche || 0), 0);
        const totalCamion = ltsFincasLive > 0
          ? ltsFincasLive
          : Number((viajeActivo as any)._litrosRecogidos || viajeActivo.totalLitrosRecogidos || viajeActivo.totalLitrosFinca || 0);
        const yaAsignado = (viajeActivo as any)._litrosEntregados || viajeActivo.totalLitrosEntregados || 0;
        const ltsDisponibles = Math.max(0, totalCamion - yaAsignado);
        const ticketsDestino = viajes.filter((v) => v.id !== viajeActivo.id && v.estado !== 'FINALIZADO');

        const previewDestinoNombre = (() => {
          if (modoTraspaso === 'EXISTENTE') {
            const dest = ticketsDestino.find((t) => t.id === Number(formTraspaso.ticketDestinoId));
            return dest ? `Ticket #${dest.codigoTicket || dest.id} - ${dest.choferNombre || dest.nombreConductor}` : 'Seleccionar Ticket Destino';
          } else {
            const ch = conductores.find((c: any) => c.id === Number(traspasoChoferDestinoId));
            return ch ? (ch.nombreCompleto || ch.nombre) : 'Seleccionar Conductor';
          }
        })();

        return (
          <div style={{ position: 'fixed', inset: 0, zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', padding: '16px' }}>
            <div className="content-card" style={{ maxWidth: '540px', width: '95%', borderRadius: '16px', border: '1.5px solid #0d948840', boxShadow: '0 20px 45px rgba(13, 148, 136, 0.2)', overflow: 'hidden', padding: 0, background: '#ffffff' }}>
              {/* Header gradiente teal */}
              <div style={{ background: 'linear-gradient(135deg, #f0fdfa 0%, #ccfbf1 100%)', borderBottom: '1px solid #99f6e4', padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{ background: '#0d9488', color: '#ffffff', width: '42px', height: '42px', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px', boxShadow: '0 4px 10px rgba(13, 148, 136, 0.3)' }}>
                    <i className="fa-solid fa-right-left"></i>
                  </div>
                  <div>
                    <h2 style={{ fontSize: '17px', fontWeight: 800, color: '#115e59', margin: 0 }}>Traspaso de Leche a Otro Chofer</h2>
                    <p style={{ fontSize: '12px', color: '#0f766e', margin: '2px 0 0 0' }}>Transferir carga recolectada a otro conductor / viaje</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalTraspaso(false)}
                  style={{ color: '#0f766e', fontSize: '24px', background: 'none', border: 'none', cursor: 'pointer', lineHeight: 1 }}
                >
                  &times;
                </button>
              </div>

              <form
                style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (modoTraspaso === 'EXISTENTE') {
                    if (!formTraspaso.ticketDestinoId || Number(formTraspaso.ticketDestinoId) <= 0) {
                      toast.error('Seleccione un viaje / cisterna destino');
                      return;
                    }
                  } else {
                    if (!traspasoChoferDestinoId || Number(traspasoChoferDestinoId) <= 0) {
                      toast.error('Seleccione el conductor de destino');
                      return;
                    }
                  }
                  if (!formTraspaso.litrosTraspaso || Number(formTraspaso.litrosTraspaso) <= 0) {
                    toast.error('Ingrese litros válidos a transferir');
                    return;
                  }
                  traspasoMutation.mutate(viajeActivo.id);
                }}
              >
                <div style={{ padding: '20px', background: '#ffffff' }}>
                  {/* RESUMEN DEL TICKET ORIGEN */}
                  <div style={{ background: '#f8fafc', border: '1.5px solid #e2e8f0', borderRadius: '12px', padding: '12px 16px', marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Ticket Origen:</span>
                      <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#0f172a', marginTop: '2px' }}>
                        #{viajeActivo.codigoTicket || viajeActivo.id} - {viajeActivo.choferNombre || viajeActivo.nombreConductor}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Volumen Disponible:</span>
                      <div style={{ fontSize: '18px', fontWeight: 900, color: '#0d9488', marginTop: '2px' }}>
                        {(ltsDisponibles > 0 ? ltsDisponibles : totalCamion).toLocaleString()} Lts
                      </div>
                    </div>
                  </div>

                  {/* SELECTOR DE MODO: EXISTENTE VS NUEVO */}
                  <div style={{ marginBottom: '16px' }}>
                    <label style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px', display: 'block' }}>
                      <i className="fa-solid fa-layer-group" style={{ color: '#0d9488', marginRight: '4px' }}></i> Modo de Asignación del Ticket Destino:
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', background: '#f1f5f9', padding: '4px', borderRadius: '10px' }}>
                      <button
                        type="button"
                        onClick={() => setModoTraspaso('EXISTENTE')}
                        className="btn"
                        style={{
                          height: '36px',
                          fontSize: '12px',
                          fontWeight: 800,
                          borderRadius: '8px',
                          background: modoTraspaso === 'EXISTENTE' ? '#0d9488' : 'transparent',
                          color: modoTraspaso === 'EXISTENTE' ? '#ffffff' : '#475569',
                          border: 'none',
                          transition: 'all 0.2s',
                        }}
                      >
                        <i className="fa-solid fa-ticket"></i> Ticket Ya Creado
                      </button>
                      <button
                        type="button"
                        onClick={() => setModoTraspaso('NUEVO')}
                        className="btn"
                        style={{
                          height: '36px',
                          fontSize: '12px',
                          fontWeight: 800,
                          borderRadius: '8px',
                          background: modoTraspaso === 'NUEVO' ? '#0d9488' : 'transparent',
                          color: modoTraspaso === 'NUEVO' ? '#ffffff' : '#475569',
                          border: 'none',
                          transition: 'all 0.2s',
                        }}
                      >
                        <i className="fa-solid fa-plus-circle"></i> Crear Ticket Automático
                      </button>
                    </div>
                  </div>

                  {/* SECCIÓN MODO 1: TICKET YA CREADO */}
                  {modoTraspaso === 'EXISTENTE' ? (
                    <div style={{ marginBottom: '16px' }}>
                      <label style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px', display: 'block' }}>
                        <i className="fa-solid fa-ticket-simple" style={{ color: '#0d9488' }}></i> Seleccionar Ticket de Destino *
                      </label>
                      <SearchableSelect
                        value={formTraspaso.ticketDestinoId ? String(formTraspaso.ticketDestinoId) : ''}
                        onChange={(val) => setFormTraspaso({ ...formTraspaso, ticketDestinoId: Number(val || 0) })}
                        options={[
                          { value: '', label: '-- Seleccione Cisterna / Viaje Destino --' },
                          ...ticketsDestino.map((t) => ({
                            value: String(t.id),
                            label: `Ticket #${t.codigoTicket || t.id} — ${t.choferNombre || t.nombreConductor} (${t.camionPlaca || 'Cisterna'})`,
                          })),
                        ]}
                        placeholder="-- Seleccione Cisterna / Viaje Destino --"
                      />
                      <small style={{ fontSize: '11px', color: '#64748b', marginTop: '4px', display: 'block' }}>
                        Selecciona el viaje abierto del chofer receptor que recibirá los litros.
                      </small>
                    </div>
                  ) : (
                    /* SECCIÓN MODO 2: CREAR NUEVO TICKET AUTOMÁTICAMENTE */
                    <div style={{ marginBottom: '16px' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '10px' }}>
                        <div>
                          <label style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px', display: 'block' }}>
                            <i className="fa-solid fa-user-check" style={{ color: '#0d9488' }}></i> Chofer de Destino *
                          </label>
                          <ChoferSelect
                            value={traspasoChoferDestinoId}
                            onChange={(val) => setTraspasoChoferDestinoId(val)}
                            placeholder="-- Seleccionar Conductor --"
                          />
                        </div>
                        <div>
                          <label style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px', display: 'block' }}>
                            <i className="fa-solid fa-calendar-day" style={{ color: '#0d9488' }}></i> Fecha del Ticket
                          </label>
                          <input
                            type="date"
                            value={traspasoFechaDestino}
                            onChange={(e) => setTraspasoFechaDestino(e.target.value)}
                            className="form-input"
                            style={{ height: '42px', fontSize: '13px', fontWeight: 700, borderRadius: '8px', border: '1.5px solid #cbd5e1' }}
                          />
                        </div>
                      </div>
                      <small style={{ fontSize: '11px', color: '#0d9488', fontWeight: 600, marginTop: '6px', display: 'block' }}>
                        ✨ Se creará automáticamente un nuevo ticket en estado ABIERTO para el chofer seleccionado.
                      </small>
                    </div>
                  )}

                  {/* VOLUMEN A TRASPASAR */}
                  <div style={{ marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                      <label style={{ fontSize: '12px', fontWeight: 700, color: '#334155', margin: 0 }}>
                        <i className="fa-solid fa-faucet-drip" style={{ color: '#0d9488' }}></i> Litros a Traspasar *
                      </label>
                      <button
                        type="button"
                        onClick={() => setFormTraspaso({ ...formTraspaso, litrosTraspaso: ltsDisponibles > 0 ? ltsDisponibles : totalCamion })}
                        style={{ fontSize: '11px', fontWeight: 800, color: '#0d9488', background: '#f0fdfa', border: '1px solid #99f6e4', padding: '2px 8px', borderRadius: '6px', cursor: 'pointer' }}
                      >
                        Traspasar Todo el Tanque
                      </button>
                    </div>
                    <div style={{ position: 'relative' }}>
                      <input
                        type="number"
                        value={formTraspaso.litrosTraspaso}
                        onChange={(e) => setFormTraspaso({ ...formTraspaso, litrosTraspaso: e.target.value === '' ? '' : Number(e.target.value) })}
                        className="form-input"
                        min="1"
                        step="1"
                        required
                        style={{ height: '44px', fontSize: '17px', fontWeight: 800, color: '#0d9488', background: '#f0fdfa', border: '2px solid #5eead4', paddingRight: '48px' }}
                      />
                      <span style={{ position: 'absolute', right: '14px', top: '12px', fontSize: '13px', fontWeight: 800, color: '#0d9488', pointerEvents: 'none' }}>
                        Lts
                      </span>
                    </div>
                  </div>

                  {/* OBSERVACIÓN */}
                  <div style={{ marginBottom: '16px' }}>
                    <label style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px', display: 'block' }}>
                      <i className="fa-solid fa-comment-dots" style={{ color: '#64748b' }}></i> Nota / Motivo del Traspaso (Opcional)
                    </label>
                    <input
                      type="text"
                      value={formTraspaso.observacion}
                      onChange={(e) => setFormTraspaso({ ...formTraspaso, observacion: e.target.value })}
                      className="form-input"
                      placeholder="Ej: Traspaso de leche para completar viaje de despacho..."
                      style={{ height: '40px', fontSize: '13px', borderRadius: '8px', border: '1.5px solid #cbd5e1' }}
                    />
                  </div>

                  {/* DIAGRAMA VISUAL DE TRAZABILIDAD DEL TRASPASO */}
                  <div style={{ background: '#f0fdfa', border: '1.5px dashed #5eead4', borderRadius: '12px', padding: '12px 14px' }}>
                    <div style={{ fontSize: '11px', fontWeight: 800, color: '#0f766e', textTransform: 'uppercase', marginBottom: '6px' }}>
                      <i className="fa-solid fa-route"></i> Flujo del Traspaso Logístico:
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: '12px' }}>
                      <div style={{ flex: 1, background: '#ffffff', padding: '6px 10px', borderRadius: '6px', border: '1px solid #ccfbf1', textAlign: 'center' }}>
                        <span style={{ display: 'block', fontSize: '10.5px', color: '#64748b' }}>ORIGEN</span>
                        <strong style={{ color: '#0f172a', fontSize: '12px' }}>
                          {viajeActivo.choferNombre || viajeActivo.nombreConductor}
                        </strong>
                      </div>
                      <div style={{ color: '#0d9488', fontSize: '16px', fontWeight: 900 }}>
                        <i className="fa-solid fa-arrow-right-long"></i>
                      </div>
                      <div style={{ flex: 1, background: '#ffffff', padding: '6px 10px', borderRadius: '6px', border: '1px solid #ccfbf1', textAlign: 'center' }}>
                        <span style={{ display: 'block', fontSize: '10.5px', color: '#64748b' }}>DESTINO</span>
                        <strong style={{ color: '#0d9488', fontSize: '12px' }}>
                          {previewDestinoNombre}
                        </strong>
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', padding: '14px 20px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', borderRadius: '0 0 16px 16px' }}>
                  <button type="button" onClick={() => setModalTraspaso(false)} className="btn btn-outline" style={{ height: '40px', padding: '0 18px', fontWeight: 600 }}>
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={traspasoMutation.isPending}
                    className="btn btn-primary"
                    style={{ background: 'linear-gradient(135deg, #0d9488, #059669)', border: 'none', fontWeight: 800, padding: '0 22px', height: '42px', color: '#fff', borderRadius: '8px', boxShadow: '0 4px 14px rgba(13,148,136,0.3)', display: 'inline-flex', alignItems: 'center', gap: '8px' }}
                  >
                    <i className="fa-solid fa-right-left"></i> {traspasoMutation.isPending ? 'Traspasando...' : 'Confirmar Traspaso'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* MODAL 8: FINALIZAR Y CERRAR VIAJE                                         */}
      {/* ========================================================================= */}
      {modalCerrarViaje && viajeActivo && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', padding: '16px' }}>
          <div className="content-card" style={{ width: '100%', maxWidth: '440px', padding: '24px', borderRadius: '16px' }}>
            <h3 style={{ fontSize: '16px', fontWeight: 800, margin: '0 0 16px 0', color: '#0f172a' }}>
              <i className="fa-solid fa-lock" style={{ color: '#059669', marginRight: '8px' }}></i>
              Finalizar y Cerrar Ticket #{viajeActivo.codigoTicket || viajeActivo.id}
            </h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                cerrarViajeMutation.mutate(viajeActivo.id);
              }}
            >
              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label className="form-label">Odómetro Final (Km)</label>
                <input
                  type="number"
                  value={formCerrar.odometroFinalKm}
                  onChange={(e) => setFormCerrar({ ...formCerrar, odometroFinalKm: e.target.value })}
                  className="form-input"
                  placeholder="Ej: 145320"
                />
              </div>

              <div className="form-group" style={{ marginBottom: '20px' }}>
                <label className="form-label">Observaciones Finales</label>
                <input
                  type="text"
                  value={formCerrar.observaciones}
                  onChange={(e) => setFormCerrar({ ...formCerrar, observaciones: e.target.value })}
                  className="form-input"
                  placeholder="Conclusiones del viaje..."
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" onClick={() => setModalCerrarViaje(false)} className="btn btn-outline">
                  Cancelar
                </button>
                <button type="submit" disabled={cerrarViajeMutation.isPending} className="btn btn-primary" style={{ fontWeight: 800, background: '#059669' }}>
                  {cerrarViajeMutation.isPending ? 'Cerrando...' : 'Confirmar Cierre'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: MODIFICAR FINCAS DE LA RUTA EN CALIENTE (REGLA DE BLINDAJE)        */}
      {/* ========================================================================= */}
      {modalModificarFincasTicket && ticketParaModificarFincas && (() => {
        const paradasActuales = fincasTicketsMap[ticketParaModificarFincas.id] || [];

        const fincasFiltradasModal = fincas.filter((f) => {
          if (!busquedaFincaModalTicket.trim()) return true;
          const q = busquedaFincaModalTicket.toLowerCase();
          return (
            (f.nombre && f.nombre.toLowerCase().includes(q)) ||
            (f.codigo && f.codigo.toLowerCase().includes(q)) ||
            (f.propietarioNombre && f.propietarioNombre.toLowerCase().includes(q))
          );
        });

        return (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(15, 23, 42, 0.75)',
              backdropFilter: 'blur(5px)',
              padding: '16px',
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '620px',
                background: '#ffffff',
                borderRadius: '20px',
                overflow: 'hidden',
                boxShadow: '0 25px 60px -15px rgba(0,0,0,0.35)',
                display: 'flex',
                flexDirection: 'column',
                maxHeight: '90vh',
              }}
            >
              {/* Header */}
              <div
                style={{
                  padding: '18px 22px',
                  background: 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)',
                  color: '#ffffff',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span
                      style={{
                        background: 'rgba(56, 189, 248, 0.2)',
                        color: '#38bdf8',
                        padding: '2px 8px',
                        borderRadius: '6px',
                        fontSize: '11px',
                        fontWeight: 800,
                        border: '1px solid rgba(56, 189, 248, 0.35)',
                      }}
                    >
                      Ticket #{ticketParaModificarFincas.codigoTicket || ticketParaModificarFincas.id}
                    </span>
                    <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                      {ticketParaModificarFincas.camionPlaca} • {ticketParaModificarFincas.choferNombre || ticketParaModificarFincas.nombreConductor}
                    </span>
                  </div>
                  <h3 style={{ fontSize: '16px', fontWeight: 800, margin: '4px 0 0 0', color: '#ffffff' }}>
                    Modificar Fincas de la Ruta (En Caliente)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setModalModificarFincasTicket(false)}
                  style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '22px', cursor: 'pointer' }}
                >
                  &times;
                </button>
              </div>

              {/* Banner Informativo de Blindaje */}
              <div
                style={{
                  padding: '12px 20px',
                  background: '#f8fafc',
                  borderBottom: '1px solid #e2e8f0',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  fontSize: '12px',
                }}
              >
                <i className="fa-solid fa-shield-halved text-emerald-600 text-lg"></i>
                <div style={{ color: '#334155' }}>
                  <strong>Regla de Blindaje activa:</strong> Fincas vacías (0 L) se pueden agregar o remover libremente. Fincas con leche ya cargada (&gt; 0 L) están protegidas y no se pueden retirar.
                </div>
              </div>

              {/* Buscador */}
              <div style={{ padding: '14px 20px 8px 20px' }}>
                <div style={{ position: 'relative' }}>
                  <i
                    className="fa-solid fa-magnifying-glass"
                    style={{ position: 'absolute', left: '12px', top: '12px', color: '#94a3b8', fontSize: '13px' }}
                  ></i>
                  <input
                    type="text"
                    value={busquedaFincaModalTicket}
                    onChange={(e) => setBusquedaFincaModalTicket(e.target.value)}
                    placeholder="Buscar finca por nombre, código o productor..."
                    className="form-input"
                    style={{ paddingLeft: '34px', height: '38px', borderRadius: '10px', fontSize: '13px', width: '100%' }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px', fontSize: '11.5px', color: '#64748b' }}>
                  <span>
                    Seleccionadas: <strong style={{ color: '#0f172a' }}>{fincasSeleccionadasTicket.length}</strong> fincas
                  </span>
                  <span>
                    Blindadas: <strong style={{ color: '#059669' }}>{fincasBloqueadasTicket.length}</strong> con leche
                  </span>
                </div>
              </div>

              {/* Lista de Fincas para Selección */}
              <div style={{ flex: 1, overflowY: 'auto', padding: '8px 20px', maxHeight: '45vh' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {fincasFiltradasModal.map((f) => {
                    const estaBloqueada = fincasBloqueadasTicket.includes(f.id);
                    const estaSeleccionada = fincasSeleccionadasTicket.includes(f.id);

                    const toggleFinca = () => {
                      if (estaBloqueada) {
                        toast.warning(`La finca "${f.nombre}" ya tiene leche cargada en el camión y no puede ser removida.`);
                        return;
                      }
                      setFincasSeleccionadasTicket((prev) =>
                        estaSeleccionada ? prev.filter((id) => id !== f.id) : [...prev, f.id]
                      );
                    };

                    return (
                      <div
                        key={f.id}
                        onClick={toggleFinca}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '10px 14px',
                          borderRadius: '12px',
                          border: estaBloqueada
                            ? '1.5px solid #a7f3d0'
                            : estaSeleccionada
                            ? '1.5px solid #93c5fd'
                            : '1px solid #e2e8f0',
                          background: estaBloqueada
                            ? '#f0fdf4'
                            : estaSeleccionada
                            ? '#eff6ff'
                            : '#ffffff',
                          cursor: estaBloqueada ? 'not-allowed' : 'pointer',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <input
                            type="checkbox"
                            checked={estaSeleccionada}
                            disabled={estaBloqueada}
                            onChange={() => {}}
                            style={{ width: '16px', height: '16px', cursor: estaBloqueada ? 'not-allowed' : 'pointer' }}
                          />
                          <div>
                            <div style={{ fontSize: '13px', fontWeight: 800, color: '#0f172a' }}>
                              {f.nombre} {f.codigo ? `(${f.codigo})` : ''}
                            </div>
                            <div style={{ fontSize: '11px', color: '#64748b' }}>
                              {f.propietarioNombre || 'Sin productor asignado'}
                            </div>
                          </div>
                        </div>

                        <div>
                          {estaBloqueada ? (
                            <span
                              style={{
                                background: '#dcfce7',
                                color: '#15803d',
                                border: '1px solid #86efac',
                                fontSize: '10.5px',
                                fontWeight: 800,
                                padding: '2px 8px',
                                borderRadius: '12px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                              }}
                            >
                              <i className="fa-solid fa-lock"></i> Blindada (&gt;0 L)
                            </span>
                          ) : estaSeleccionada ? (
                            <span
                              style={{
                                background: '#dbeafe',
                                color: '#1d4ed8',
                                fontSize: '10.5px',
                                fontWeight: 800,
                                padding: '2px 8px',
                                borderRadius: '12px',
                              }}
                            >
                              ✓ En Ruta
                            </span>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Footer */}
              <div
                style={{
                  padding: '14px 20px',
                  background: '#f8fafc',
                  borderTop: '1px solid #e2e8f0',
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '10px',
                }}
              >
                <button
                  type="button"
                  onClick={() => setModalModificarFincasTicket(false)}
                  className="btn btn-outline"
                  style={{ borderRadius: '10px', padding: '8px 16px', fontSize: '12.5px', fontWeight: 700 }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={modificarFincasTicketMutation.isPending}
                  onClick={() => {
                    modificarFincasTicketMutation.mutate({
                      ticketId: ticketParaModificarFincas.id,
                      fincaIds: fincasSeleccionadasTicket,
                    });
                  }}
                  className="btn btn-primary"
                  style={{
                    borderRadius: '10px',
                    padding: '8px 20px',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
                    border: 'none',
                    color: '#ffffff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  {modificarFincasTicketMutation.isPending ? (
                    <>
                      <i className="fa-solid fa-spinner fa-spin"></i> Guardando...
                    </>
                  ) : (
                    <>
                      <i className="fa-solid fa-check"></i> Aplicar Cambios a la Ruta
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL VALIDAR ENTREGA DE SALIDA + ADJUNTAR IMAGEN */}
      {salidaValidarModal && (
        <div
          onClick={() => !validandoSalida && setSalidaValidarModal(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9998,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(4px)',
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '480px',
              background: '#ffffff',
              borderRadius: '16px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                background: 'linear-gradient(135deg, #065f46, #059669)',
                color: '#ffffff',
                padding: '14px 18px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#ffffff' }}>
                  <i className="fa-solid fa-industry" style={{ marginRight: '8px' }}></i>
                  Validar Entrega — Salida #{salidaValidarModal.item.id}
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '11.5px', color: '#d1fae5' }}>
                  Destino: {salidaValidarModal.item.nombreCompania || 'Compañía'}
                </p>
              </div>
              <button
                type="button"
                disabled={validandoSalida}
                onClick={() => setSalidaValidarModal(null)}
                style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '18px', cursor: 'pointer' }}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const lts = Number(salidaValidarModal.litros || 0);
                if (!lts || lts <= 0) {
                  toast.error('Ingresa una cantidad válida de litros recibidos en planta.');
                  return;
                }
                setValidandoSalida(true);
                try {
                  await operacionesApi.validarEntregaCompania(Number(salidaValidarModal.item.id), {
                    litrosConfirmados: lts,
                    litrosRecibidosCompania: lts,
                    observaciones: salidaValidarModal.obs.trim(),
                    observacion: salidaValidarModal.obs.trim(),
                    fotoReciboUrl: salidaValidarModal.foto || undefined,
                  });
                  toast.success(`Entrega de Salida #${salidaValidarModal.item.id} validada exitosamente`);
                  queryClient.invalidateQueries({ queryKey: ['rutas-despachos-hoy'] });
                  queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
                  queryClient.invalidateQueries({ queryKey: ['despachos-companias'] });
                  setSalidaValidarModal(null);
                } catch (err: any) {
                  toast.error(err?.response?.data?.message || 'Error al validar la entrega de salida');
                } finally {
                  setValidandoSalida(false);
                }
              }}
              style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '12px' }}
            >
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Litros Confirmados por Medidor / Planta *
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={salidaValidarModal.litros}
                  onChange={(e) => setSalidaValidarModal((p) => (p ? { ...p, litros: e.target.value } : p))}
                  className="form-input"
                  style={{ width: '100%', fontWeight: 800, fontSize: '15px', color: '#059669' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Adjuntar Imagen / Foto del Recibo (Opcional)
                </label>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const b64 = await comprimirImagenRecibo(file);
                      setSalidaValidarModal((p) => (p ? { ...p, foto: b64 } : p));
                      toast.success('Imagen adjuntada correctamente');
                    } catch {
                      toast.error('No se pudo procesar la imagen');
                    }
                  }}
                  style={{ fontSize: '12px', width: '100%' }}
                />
                {salidaValidarModal.foto && (
                  <div style={{ marginTop: '8px', position: 'relative', display: 'inline-block' }}>
                    <img
                      src={salidaValidarModal.foto}
                      alt="Recibo de salida"
                      style={{ maxHeight: '140px', borderRadius: '8px', border: '1px solid #cbd5e1', display: 'block' }}
                    />
                    <button
                      type="button"
                      onClick={() => setSalidaValidarModal((p) => (p ? { ...p, foto: '' } : p))}
                      style={{
                        position: 'absolute',
                        top: '4px',
                        right: '4px',
                        width: '24px',
                        height: '24px',
                        borderRadius: '999px',
                        border: 'none',
                        background: '#e11d48',
                        color: '#fff',
                        fontSize: '11px',
                        cursor: 'pointer',
                      }}
                      title="Quitar imagen"
                    >
                      <i className="fa-solid fa-trash"></i>
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Observación / Ticket de Pesaje (Opcional)
                </label>
                <textarea
                  rows={2}
                  value={salidaValidarModal.obs}
                  onChange={(e) => setSalidaValidarModal((p) => (p ? { ...p, obs: e.target.value } : p))}
                  className="form-input"
                  placeholder="Ej: Ticket #5829, recibido conforme..."
                  style={{ width: '100%', resize: 'none' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '8px', borderTop: '1px solid #e2e8f0' }}>
                <button
                  type="button"
                  disabled={validandoSalida}
                  onClick={() => setSalidaValidarModal(null)}
                  className="btn btn-outline"
                  style={{ height: '38px', padding: '0 16px', fontWeight: 600 }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={validandoSalida}
                  className="btn btn-success"
                  style={{
                    height: '38px',
                    padding: '0 18px',
                    fontWeight: 800,
                    background: 'linear-gradient(135deg, #059669, #10b981)',
                    border: 'none',
                    color: '#fff',
                    borderRadius: '8px',
                    cursor: 'pointer',
                  }}
                >
                  {validandoSalida ? 'Guardando...' : 'Confirmar Entrega'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL GALERÍA DE EVIDENCIAS PARA PROPIETARIO */}
      <EvidenciasGaleriaModal
        data={evidenciasModal}
        onClose={() => setEvidenciasModal(null)}
        onZoom={(img) => setFotoReciboModal(img)}
      />

      {/* MODAL VISUALIZADOR DE RECIBO DE FINCA */}
      {fotoReciboModal && (
        <div
          onClick={() => setFotoReciboModal(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(15, 23, 42, 0.85)',
            backdropFilter: 'blur(5px)',
            padding: '20px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'relative',
              maxWidth: '90vw',
              maxHeight: '90vh',
              background: '#ffffff',
              borderRadius: '16px',
              overflow: 'hidden',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px 18px',
                background: '#0f172a',
                color: '#ffffff',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', fontWeight: 800 }}>
                <i className="fa-solid fa-receipt" style={{ color: '#38bdf8' }}></i>
                <span>Comprobante / Recibo de Finca</span>
              </div>
              <button
                type="button"
                onClick={() => setFotoReciboModal(null)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#94a3b8',
                  fontSize: '20px',
                  cursor: 'pointer',
                  padding: '4px',
                }}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <div style={{ padding: '12px', background: '#020617', display: 'flex', justifyContent: 'center', alignItems: 'center', overflow: 'auto', maxHeight: 'calc(90vh - 60px)' }}>
              <img
                src={fotoReciboModal}
                alt="Comprobante de finca"
                style={{ maxWidth: '100%', maxHeight: '80vh', objectFit: 'contain', borderRadius: '8px' }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
