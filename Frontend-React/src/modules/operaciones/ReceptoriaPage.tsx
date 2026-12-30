import { getHoyLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { operacionesApi } from '@/api/operaciones.api';
import { catalogosApi } from '@/api/catalogos.api';
import { sistemaApi } from '@/api/sistema.api';
import { finanzasApi } from '@/api/finanzas.api';
import { useAuth } from '@/hooks/useAuth';
import { useAuthStore } from '@/stores/authStore';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import { SemaforoToleranciaBadge } from '@/components/common/SemaforoToleranciaBadge';
import { CamionSelect, ChoferSelect, CompaniaSelect, TipoLecheSelect } from '@/components/selectors';
import { confirmDeleteOrDeactivate, confirmDialog } from '@/lib/sweetalert';
import Swal from 'sweetalert2';
import type { CompaniaDto, CamionDto, UsuarioDto, DespachoCompaniaDto, ControlRutaDto } from '@/types';
import { viajeEstaEnviadoAReceptoria, esReceptoriaPrincipal, esTicketVisibleEnReceptoria } from '@/utils/procesoViaje';
import { ExamenLecheModal } from './components/ExamenLecheModal';
import { comprimirImagenArchivo } from '@/api/examenesLeche.api';

const getOrigenDespacho = (item: any) => {
  const esDesdeReceptoria =
    typeof item?.esSalidaDeSilo === 'boolean'
      ? item.esSalidaDeSilo
      : Number(item?.controlRutaId || 0) <= 0;

  if (esDesdeReceptoria) {
    return {
      label: '🏭 SALE DE RECEPTORÍA',
      bg: '#ede9fe',
      color: '#6d28d9',
      border: '#ddd6fe',
    };
  }
  return {
    label: '🚜 DIRECTO DE FINCA',
    bg: '#fef3c7',
    color: '#b45309',
    border: '#fde68a',
  };
};

export const ReceptoriaPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { canCreate: canCreateEntregas, canEdit: canEditEntregas, canDelete: canDeleteEntregas } = useModulePermissions('ENTREGAS');
  const hasBufala = useAuthStore((state) => state.hasTenantModule('MOD_LECHE_BUFALA'));
  const hasCalidadLeche = useAuthStore((state) => state.hasTenantModule('MOD_CALIDAD_LECHE'));
  const hoyStr = getHoyLocalYMD();

  // Calidad de Leche (Exámenes y Recibos opcionales en Receptoría)
  const [modalExamenLecheOpen, setModalExamenLecheOpen] = useState(false);
  const [examenLecheDefaults, setExamenLecheDefaults] = useState<any>(null);
  const [fotoExamenTicket, setFotoExamenTicket] = useState<string>('');
  const [fotoReciboTicket, setFotoReciboTicket] = useState<string>('');

  // Filtros globales de la vista (soporta ?fecha=YYYY-MM-DD al navegar desde Rutas)
  const [searchParams] = useSearchParams();
  const [filtroFecha, setFiltroFecha] = useState<string>(() => {
    const qFecha = new URLSearchParams(window.location.search).get('fecha');
    return qFecha && /^\d{4}-\d{2}-\d{2}$/.test(qFecha) ? qFecha : hoyStr;
  });
  const navigate = useNavigate();

  useEffect(() => {
    const pFecha = searchParams.get('fecha');
    if (pFecha && /^\d{4}-\d{2}-\d{2}$/.test(pFecha)) {
      setFiltroFecha(pFecha);
      setSegmentoActivo('ENTRADAS');
    }
  }, [searchParams]);
  const [filtroEstado, setFiltroEstado] = useState<string>('TODOS');
  const [busquedaBandeja, setBusquedaBandeja] = useState<string>('');
  const [segmentoActivo, setSegmentoActivo] = useState<'ENTRADAS' | 'SALIDAS' | 'HISTORIAL'>('ENTRADAS');
  const [filtroMovimientoTabla, setFiltroMovimientoTabla] = useState<'TODOS' | 'ENTRADAS' | 'SALIDAS'>('TODOS');
  const [subFiltroEntradas, setSubFiltroEntradas] = useState<'TODAS' | 'EN_SILOS' | 'RECEPCIONADAS'>('TODAS');
  const [subFiltroSalidas, setSubFiltroSalidas] = useState<'TODAS' | 'EN_TRANSITO' | 'FINALIZADAS'>('TODAS');
  const [mostrarFormulario, setMostrarFormulario] = useState<boolean>(false);

  // Filtros específicos de la tabla de entregas
  const [filtroChoferTabla, setFiltroChoferTabla] = useState<string>('');
  const [filtroCompaniaTabla, setFiltroCompaniaTabla] = useState<string>('');
  const [busquedaTabla, setBusquedaTabla] = useState<string>('');
  const [pageSize, setPageSize] = useState<number>(10);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [sortColumn, setSortColumn] = useState<string>('fecha');
  const [sortAsc, setSortAsc] = useState<boolean>(false);

  // Modales
  const [modalNuevoDespacho, setModalNuevoDespacho] = useState<boolean>(false);
  const [intentoEmitirSalida, setIntentoEmitirSalida] = useState<boolean>(false);

  useEffect(() => {
    if (!modalNuevoDespacho) {
      setIntentoEmitirSalida(false);
    }
  }, [modalNuevoDespacho]);
  const [modalConfirmar, setModalConfirmar] = useState<boolean>(false);
  const [modalVerFotoRecibo, setModalVerFotoRecibo] = useState<string | null>(null);
  const [rotacionWebFoto, setRotacionWebFoto] = useState<number>(0);
  const [despachoSeleccionado, setDespachoSeleccionado] = useState<DespachoCompaniaDto | null>(null);
  const [litrosConfirmadosInput, setLitrosConfirmadosInput] = useState<number>(0);
  const [obsConfirmacionInput, setObsConfirmacionInput] = useState<string>('');
  const [fotoReciboConfirmar, setFotoReciboConfirmar] = useState<string>('');
  const [analizandoReciboCompania, setAnalizandoReciboCompania] = useState<boolean>(false);
  const [ocrReciboCompania, setOcrReciboCompania] = useState<{
    estado?: 'COINCIDE' | 'DISCREPANCIA' | 'ILEGIBLE' | null;
    litrosDetectados?: number | null;
    mensaje?: string | null;
  } | null>(null);

  // Formulario rápido de entrega directa
  const [formEntrega, setFormEntrega] = useState({
    fecha: hoyStr,
    usuarioId: !canEditEntregas && user?.id ? user.id : 0,
    companiaId: 0,
    litros: 0,
    observacion: '',
  });

  // Formulario nuevo despacho a quesera / salida con multi-destinos
  interface DestinoSalidaRow {
    id: string;
    companiaId: number;
    litrosDespachados: number;
    tipoLeche: string;
    numeroGuiaSADA: string;
    observacion: string;
    cicloId?: number;
  }

  const [despachoCamionId, setDespachoCamionId] = useState<number>(0);
  const [fechaDespacho, setFechaDespacho] = useState<string>(() => getHoyLocalYMD());
  const [modalEditarDespacho, setModalEditarDespacho] = useState(false);
  const [despachoAEditar, setDespachoAEditar] = useState<any>(null);
  const [despachoUsuarioId, setDespachoUsuarioId] = useState<number>(0);
  const [destinosSalida, setDestinosSalida] = useState<DestinoSalidaRow[]>([
    { id: '1', companiaId: 0, litrosDespachados: 0, tipoLeche: 'VACA', numeroGuiaSADA: '', observacion: '' }
  ]);

  // Modal Auditoría y Validación de Litros y Recibos por Finca antes de Receptoría
  const [modalValidarFincasTicket, setModalValidarFincasTicket] = useState<boolean>(false);
  const [busquedaFincasValidar, setBusquedaFincasValidar] = useState<string>('');
  const [ticketsFincasValidadas, setTicketsFincasValidadas] = useState<Set<number>>(new Set());

  // Modal Verificar y Recibir Leche de Ruta (con Recargar y Despachar)
  const [modalVerificarViaje, setModalVerificarViaje] = useState<boolean>(false);
  const [viajeParaRecibir, setViajeParaRecibir] = useState<any | null>(null);
  const [litrosRecibidosInput, setLitrosRecibidosInput] = useState<number>(0);
  const [modoRecepcion, setModoRecepcion] = useState<'DEJAR_EN_RECEPTORIA' | 'RECARGAR_Y_DESPACHAR'>('DEJAR_EN_RECEPTORIA');
  const [recargaSilosInput, setRecargaSilosInput] = useState<number>(0);
  const [destinosRecarga, setDestinosRecarga] = useState<DestinoSalidaRow[]>([
    { id: '1', companiaId: 0, litrosDespachados: 0, tipoLeche: 'VACA', numeroGuiaSADA: '', observacion: '' }
  ]);
  const [obsRecepcionInput, setObsRecepcionInput] = useState<string>('');
  const [tipoLecheRecepcion, setTipoLecheRecepcion] = useState<'VACA' | 'BUFALA' | 'ACIDA'>('VACA');
  const [tipoLecheRecepcionValidado, setTipoLecheRecepcionValidado] = useState<boolean>(false);
  const [litrosRecibidosVaca, setLitrosRecibidosVaca] = useState<number>(0);
  const [litrosRecibidosBufala, setLitrosRecibidosBufala] = useState<number>(0);
  const [litrosRecibidosAcida, setLitrosRecibidosAcida] = useState<number>(0);
  const [confirmadoVaca, setConfirmadoVaca] = useState<boolean>(false);
  const [confirmadoBufala, setConfirmadoBufala] = useState<boolean>(false);
  const [confirmadoAcida, setConfirmadoAcida] = useState<boolean>(false);
  const [litrosRecibidosTransporte, setLitrosRecibidosTransporte] = useState<Record<string, number>>({});
  const [confirmadoTransporte, setConfirmadoTransporte] = useState<Record<string, boolean>>({});
  const [fincasViajeVerificar, setFincasViajeVerificar] = useState<any[]>([]);
  const [fincasVerificadasIds, setFincasVerificadasIds] = useState<Set<number>>(new Set());
  const [cargandoFincasViaje, setCargandoFincasViaje] = useState<boolean>(false);

  // Desglose real de litros de campo por tipo de leche + compañías de Transporte enviadas a Receptoría (100% dinámico)
  const desgloseCampoTicket = useMemo(() => {
    let campoVaca = 0;
    let campoBufala = 0;
    let campoAcida = 0;
    let fincasVaca = 0;
    let fincasBufala = 0;
    let fincasAcida = 0;
    const mapTransporte: Record<
      string,
      {
        key: string;
        companiaId: number;
        companiaNombre: string;
        tipoLeche: 'VACA' | 'BUFALA';
        campo: number;
        fincas: number;
      }
    > = {};

    for (const f of fincasViajeVerificar) {
      const l = Number(f.litros || f.litrosLeche || 0);
      if (l <= 0) continue;
      const t = String(f.tipoLeche || 'VACA').toUpperCase();
      const tipoServ = Number(f.tipoServicioId || f.TipoServicioId || 1);
      const compId = Number(f.companiaId || f.CompaniaId || 0);
      const compNomRaw = String(f.companiaNombre || f.CompaniaNombre || '').trim();
      const compNomUpper = compNomRaw.toUpperCase();
      const esCompReceptoria =
        !compNomUpper ||
        compNomUpper.includes('RECEPTOR') ||
        compNomUpper.includes('PLANTA PRINCIPAL');
      const esTransporteExterno = !f.esAcida && (tipoServ === 2 || (compId > 0 && !esCompReceptoria));

      if (f.esAcida) {
        campoAcida += l;
        fincasAcida++;
      } else if (esTransporteExterno) {
        const tipoBase: 'VACA' | 'BUFALA' = hasBufala && t.includes('BUFAL') ? 'BUFALA' : 'VACA';
        const nombreEtiqueta = compNomRaw || (compId > 0 ? `Compañía #${compId}` : 'Transporte');
        const key = `TRANSPORTE_${compId || nombreEtiqueta.toUpperCase()}_${tipoBase}`;
        if (!mapTransporte[key]) {
          mapTransporte[key] = {
            key,
            companiaId: compId,
            companiaNombre: nombreEtiqueta,
            tipoLeche: tipoBase,
            campo: 0,
            fincas: 0,
          };
        }
        mapTransporte[key].campo += l;
        mapTransporte[key].fincas += 1;
      } else if (hasBufala && t.includes('BUFAL')) {
        campoBufala += l;
        fincasBufala++;
      } else {
        campoVaca += l;
        fincasVaca++;
      }
    }
    const gruposTransporte = Object.values(mapTransporte).filter((g) => g.campo > 0);
    if (fincasViajeVerificar.length === 0 && viajeParaRecibir) {
      campoVaca = Number(viajeParaRecibir.totalLitrosRecogidos || viajeParaRecibir.totalLitrosFinca || 0);
    }
    const tieneVaca = campoVaca > 0 || (campoBufala === 0 && campoAcida === 0 && gruposTransporte.length === 0);
    const tieneBufala = hasBufala && campoBufala > 0;
    const tieneAcida = campoAcida > 0;
    const cantidadTipos =
      (tieneVaca ? 1 : 0) + (tieneBufala ? 1 : 0) + (tieneAcida ? 1 : 0) + gruposTransporte.length;
    return {
      campoVaca,
      campoBufala,
      campoAcida,
      fincasVaca,
      fincasBufala,
      fincasAcida,
      gruposTransporte,
      tieneVaca,
      tieneBufala,
      tieneAcida,
      tieneTransporte: gruposTransporte.length > 0,
      esMixto: cantidadTipos > 1,
    };
  }, [fincasViajeVerificar, viajeParaRecibir, hasBufala]);

  const todosTiposConfirmados =
    (!desgloseCampoTicket.tieneVaca || (confirmadoVaca && Number(litrosRecibidosVaca) > 0)) &&
    (!desgloseCampoTicket.tieneBufala || (confirmadoBufala && Number(litrosRecibidosBufala) > 0)) &&
    (!desgloseCampoTicket.tieneAcida || (confirmadoAcida && Number(litrosRecibidosAcida) > 0)) &&
    desgloseCampoTicket.gruposTransporte.every(
      (g) => Boolean(confirmadoTransporte[g.key]) && Number(litrosRecibidosTransporte[g.key] || 0) > 0
    );

  const totalLitrosRecibidosPorTipo =
    (desgloseCampoTicket.tieneVaca ? Number(litrosRecibidosVaca || 0) : 0) +
    (desgloseCampoTicket.tieneBufala ? Number(litrosRecibidosBufala || 0) : 0) +
    (desgloseCampoTicket.tieneAcida ? Number(litrosRecibidosAcida || 0) : 0) +
    desgloseCampoTicket.gruposTransporte.reduce(
      (acc, g) => acc + Number(litrosRecibidosTransporte[g.key] || 0),
      0
    );

  // Auto-inicializar litros y confirmaciones por tipo de leche y compañías de transporte al abrir recepción o cargar fincas
  useEffect(() => {
    if (!modalVerificarViaje) return;
    setLitrosRecibidosVaca(desgloseCampoTicket.tieneVaca ? desgloseCampoTicket.campoVaca : 0);
    setLitrosRecibidosBufala(desgloseCampoTicket.tieneBufala ? desgloseCampoTicket.campoBufala : 0);
    setLitrosRecibidosAcida(desgloseCampoTicket.tieneAcida ? desgloseCampoTicket.campoAcida : 0);
    const initTransp: Record<string, number> = {};
    const initConfTransp: Record<string, boolean> = {};
    let totalTranspCampo = 0;
    for (const g of desgloseCampoTicket.gruposTransporte) {
      initTransp[g.key] = g.campo;
      initConfTransp[g.key] = false;
      totalTranspCampo += g.campo;
    }
    setLitrosRecibidosTransporte(initTransp);
    setConfirmadoTransporte(initConfTransp);
    setConfirmadoVaca(false);
    setConfirmadoBufala(false);
    setConfirmadoAcida(false);
    setTipoLecheRecepcionValidado(false);
    setLitrosRecibidosInput(
      desgloseCampoTicket.campoVaca +
        desgloseCampoTicket.campoBufala +
        desgloseCampoTicket.campoAcida +
        totalTranspCampo
    );
    if (desgloseCampoTicket.tieneAcida && !desgloseCampoTicket.tieneVaca && !desgloseCampoTicket.tieneBufala) {
      setTipoLecheRecepcion('ACIDA');
    } else if (desgloseCampoTicket.tieneBufala && !desgloseCampoTicket.tieneVaca) {
      setTipoLecheRecepcion('BUFALA');
    } else {
      setTipoLecheRecepcion('VACA');
    }
  }, [modalVerificarViaje, viajeParaRecibir?.id, desgloseCampoTicket]);

  // Mantener sincronizado litrosRecibidosInput y tipoLecheRecepcionValidado con la confirmación por tipo
  useEffect(() => {
    if (!modalVerificarViaje) return;
    setLitrosRecibidosInput(totalLitrosRecibidosPorTipo);
    setTipoLecheRecepcionValidado(todosTiposConfirmados);
  }, [modalVerificarViaje, totalLitrosRecibidosPorTipo, todosTiposConfirmados]);

  // Modal Nueva Entrada por Tercero (Conductor OTROS / Camión OTROS)
  const [modalEntradaTercero, setModalEntradaTercero] = useState<boolean>(false);
  const [editandoEntradaTerceroId, setEditandoEntradaTerceroId] = useState<number | null>(null);
  const [formEntradaTercero, setFormEntradaTercero] = useState({
    fecha: hoyStr,
    fincaId: 0,
    crearFincaNueva: false,
    nuevaFincaNombre: '',
    nuevaFincaPropietario: '',
    nuevaFincaPrecioLitro: '',
    tipoLeche: 'VACA',
    litros: '',
    observacion: '',
  });

  const { data: fincasActivasTercero = [] } = useQuery<any[]>({
    queryKey: ['fincas-activas-tercero'],
    queryFn: () => catalogosApi.getFincas(true),
    staleTime: 1000 * 60 * 5,
  });

  const crearEntradaTerceroMutation = useMutation({
    mutationFn: () => {
      const payload = {
        fecha: formEntradaTercero.fecha,
        fincaId: formEntradaTercero.crearFincaNueva ? undefined : formEntradaTercero.fincaId,
        nuevaFincaNombre: formEntradaTercero.crearFincaNueva ? formEntradaTercero.nuevaFincaNombre.trim() : undefined,
        nuevaFincaPropietario: formEntradaTercero.crearFincaNueva
          ? formEntradaTercero.nuevaFincaPropietario.trim() || undefined
          : undefined,
        nuevaFincaPrecioLitro:
          formEntradaTercero.crearFincaNueva && formEntradaTercero.nuevaFincaPrecioLitro
            ? Number(formEntradaTercero.nuevaFincaPrecioLitro)
            : undefined,
        litros: Number(formEntradaTercero.litros),
        tipoLeche: hasBufala ? formEntradaTercero.tipoLeche : 'VACA',
        observacion: formEntradaTercero.observacion.trim() || undefined,
      };
      if (editandoEntradaTerceroId) {
        return operacionesApi.editarEntradaTercero(editandoEntradaTerceroId, payload);
      }
      return operacionesApi.crearEntradaTercero(payload);
    },
    onSuccess: (res) => {
      toast.success(
        res?.message ||
          (editandoEntradaTerceroId
            ? 'Ticket de entrada por tercero actualizado.'
            : 'Ticket de entrada por tercero creado (pendiente por confirmar).')
      );
      setModalEntradaTercero(false);
      setEditandoEntradaTerceroId(null);
      queryClient.invalidateQueries({ queryKey: ['viajes-activos-receptoria'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['despachos-companias'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-balance'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['fincas-activas-tercero'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-data'] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || 'Error al guardar entrada por tercero');
    },
  });

  const [formDespacho, setFormDespacho] = useState({
    camionId: 0,
    companiaId: 0,
    litrosDespachados: 0,
    tipoLeche: 'VACA',
    numeroGuiaSADA: '',
    observaciones: '',
  });

  // Catálogo de Semanas Operativas para imputación contable de despachos en días de cierre
  const { data: ciclosOperativos = [] } = useQuery<any[]>({
    queryKey: ['ciclos-operativos-receptoria'],
    queryFn: () => finanzasApi.getCiclos(),
    staleTime: 1000 * 60 * 10,
  });

  const ciclosDespachoOptions = useMemo(() => {
    const sorted = [...(ciclosOperativos || [])].sort((a: any, b: any) => Number(b.id || 0) - Number(a.id || 0));
    return [
      { value: '', label: 'Auto (según fecha)' },
      ...sorted.map((c: any) => {
        const ini = c.fechaInicio ? String(c.fechaInicio).split('T')[0] : '';
        const fin = c.fechaFin ? String(c.fechaFin).split('T')[0] : '';
        const act = String(c.estado || '').toUpperCase() === 'ABIERTO' ? ' ★ Activa' : '';
        return {
          value: String(c.id),
          label: (c.codigo || ('Semana #' + c.id)) + ' (' + ini + ' al ' + fin + ')' + act,
        };
      }),
    ];
  }, [ciclosOperativos]);

  // Queries con auto-actualización reactiva en tiempo real (cada 8s)
  const { data: entregasHoy = [], isLoading: loadingEntregas } = useQuery<any[]>({
    queryKey: ['receptoria-hoy', filtroFecha],
    queryFn: () => operacionesApi.getEntregasHoy(filtroFecha || undefined),
    refetchInterval: 8000,
  });

  const { data: rutasHoy = [] } = useQuery<any[]>({
    queryKey: ['rutas-hoy', filtroFecha],
    queryFn: () => operacionesApi.getRutasHoy(filtroFecha || undefined),
    refetchInterval: 8000,
  });

  const { data: despachosCompanias = [], isLoading: loadingDespachos } = useQuery<DespachoCompaniaDto[]>({
    queryKey: ['despachos-companias', filtroFecha],
    queryFn: () => operacionesApi.getDespachosCompanias(filtroFecha || undefined),
    refetchInterval: 8000,
  });

  const { data: viajesActivos = [] } = useQuery<ControlRutaDto[]>({
    queryKey: ['viajes-activos-receptoria', filtroFecha],
    queryFn: () => operacionesApi.getControles(filtroFecha || undefined),
    refetchInterval: 8000,
  });

  const { data: companias = [] } = useQuery<CompaniaDto[]>({
    queryKey: ['companias-receptoria'],
    queryFn: () => catalogosApi.getCompanias(true),
  });

  const { data: fincasCatalogo = [] } = useQuery<any[]>({
    queryKey: ['fincas-receptoria-catalogo'],
    queryFn: () => catalogosApi.getFincas(),
  });

  const { data: camiones = [] } = useQuery<CamionDto[]>({
    queryKey: ['camiones-receptoria'],
    queryFn: () => catalogosApi.getCamiones(true),
  });

  const { data: usuarios = [] } = useQuery<UsuarioDto[]>({
    queryKey: ['usuarios-choferes'],
    queryFn: () => sistemaApi.getUsuarios('CHOFER'),
  });

  const { data: recolecciones = [] } = useQuery<any[]>({
    queryKey: ['receptoria-fincas-hoy', filtroFecha],
    queryFn: () => operacionesApi.getRutasHoy(filtroFecha || undefined),
    refetchInterval: 8000,
  });

  const { data: conductores = [] } = useQuery<any[]>({
    queryKey: ['receptoria-conductores'],
    queryFn: () => catalogosApi.getChoferes(),
  });

  const fincasTicketsMap = useMemo(() => {
    const map: Record<number, any[]> = {};
    recolecciones.forEach((rf: any) => {
      const vId = Number(rf.controlRutaId || rf.controlId || rf.ControlRutaId || 0);
      if (vId > 0) {
        if (!map[vId]) map[vId] = [];
        map[vId].push(rf);
      }
    });
    return map;
  }, [recolecciones]);

  // Opciones con búsqueda interna para SearchableSelect
  const camionesOptions = useMemo(() => {
    return camiones.map((c) => ({
      value: c.id,
      label: `${c.placa} - ${c.marca || 'Cisterna'} ${c.modelo || ''}`.trim(),
      subLabel: `Chofer: ${c.choferNombre || 'Sin chofer asignado'} | Capacidad: ${(c.capacidadLitros || 0).toLocaleString()} L`,
      badge: `${(c.capacidadLitros || 0).toLocaleString()} L`,
    }));
  }, [camiones]);

  const conductoresOptions = useMemo(() => {
    return usuarios.map((u) => ({
      value: u.id,
      label: u.nombreCompleto || u.nombreUsuario,
      subLabel: `Usuario: ${u.nombreUsuario} | Rol: ${u.rol || 'CHOFER'}`,
    }));
  }, [usuarios]);

  const companiasOptions = useMemo(() => {
    return companias.map((c) => ({
      value: c.id,
      label: c.nombre,
      subLabel: c.contacto ? `Contacto: ${c.contacto}` : undefined,
    }));
  }, [companias]);

  const tiposLecheOptions = useMemo(() => [
    { value: 'VACA', label: '🥛 Leche de Vaca' },
    { value: 'BUFALA', label: '🐃 Leche de Búfala' },
  ], []);

  // Mutaciones
  const guardarEntregaMutation = useMutation({
    mutationFn: (dto: typeof formEntrega) => operacionesApi.guardarEntrega(dto),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Entrega registrada exitosamente');
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-hoy'] });
      setFormEntrega({
        fecha: hoyStr,
        usuarioId: !canEditEntregas && user?.id ? user.id : 0,
        companiaId: 0,
        litros: 0,
        observacion: '',
      });
      setMostrarFormulario(false);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al guardar entrega');
    },
  });

  const crearDespachoMutation = useMutation({
    mutationFn: (dto: typeof formDespacho) => operacionesApi.crearDespachoCompania(dto),
    onSuccess: (data) => {
      toast.success(data.message || 'Ticket de salida a planta creado');
      queryClient.invalidateQueries({ queryKey: ['despachos-companias'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      setModalNuevoDespacho(false);
      setFormDespacho({
        camionId: 0,
        companiaId: 0,
        litrosDespachados: 0,
        tipoLeche: 'VACA',
        numeroGuiaSADA: '',
        observaciones: '',
      });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al crear despacho');
    },
  });

  const crearDespachosMultiMutation = useMutation({
    mutationFn: async (payload: { fecha?: string; camionId: number; usuarioId: number; destinos: DestinoSalidaRow[] }) => {
      const results = [];
      for (const dest of payload.destinos) {
        const res = await operacionesApi.crearDespachoCompania({
          fecha: payload.fecha,
          camionId: payload.camionId,
          usuarioId: payload.usuarioId,
          companiaId: dest.companiaId,
          litrosDespachados: dest.litrosDespachados,
          tipoLeche: dest.tipoLeche,
          numeroGuiaSADA: dest.numeroGuiaSADA,
          observaciones: dest.observacion,
          cicloId: dest.cicloId && dest.cicloId > 0 ? dest.cicloId : undefined,
        });
        results.push(res);
      }
      return results;
    },
    onSuccess: (data) => {
      toast.success(`${data.length} Ticket(s) de salida emitido(s) con éxito`);
      queryClient.invalidateQueries({ queryKey: ['despachos-companias'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-balance'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['viajes-activos-receptoria'] });
      setModalNuevoDespacho(false);
      setDestinosSalida([
        { id: '1', companiaId: 0, litrosDespachados: 0, tipoLeche: 'VACA', numeroGuiaSADA: '', observacion: '' }
      ]);
      setDespachoCamionId(0);
      setDespachoUsuarioId(0);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al emitir despacho');
    },
  });

  const actualizarDespachoMutation = useMutation({
    mutationFn: (dto: { id: number; fecha: string; litrosDespachados: number; tipoLeche?: string; observacion?: string; cicloId?: number }) =>
      operacionesApi.actualizarDespachoCompania(dto.id, {
        fecha: dto.fecha,
        litrosDespachados: dto.litrosDespachados,
        tipoLeche: dto.tipoLeche,
        observacion: dto.observacion,
        cicloId: dto.cicloId && dto.cicloId > 0 ? dto.cicloId : undefined
      }),
    onSuccess: () => {
      toast.success('Ticket de salida actualizado correctamente');
      queryClient.invalidateQueries({ queryKey: ['despachos-companias'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-balance'] });
      setModalEditarDespacho(false);
      setDespachoAEditar(null);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al actualizar ticket de salida');
    }
  });

  const validarMutation = useMutation({
    mutationFn: ({
      id,
      litros,
      obs,
      fotoReciboUrl,
      ocrReciboEstado,
      ocrReciboLitrosDetectados,
      ocrReciboMensaje,
    }: {
      id: number;
      litros: number;
      obs: string;
      fotoReciboUrl?: string;
      ocrReciboEstado?: string | null;
      ocrReciboLitrosDetectados?: number | null;
      ocrReciboMensaje?: string | null;
    }) =>
      operacionesApi.validarEntregaCompania(id, {
        litrosConfirmados: litros,
        litrosRecibidosCompania: litros,
        observaciones: obs,
        observacion: obs,
        fotoReciboUrl: fotoReciboUrl || undefined,
        ocrReciboEstado: ocrReciboEstado || undefined,
        ocrReciboLitrosDetectados: ocrReciboLitrosDetectados ?? undefined,
        ocrReciboMensaje: ocrReciboMensaje || undefined,
      }),
    onSuccess: (data) => {
      toast.success(data.message || 'Entrega validada y conciliada');
      queryClient.invalidateQueries({ queryKey: ['despachos-companias'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['viajes-activos-receptoria'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-fincas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['controles-rutas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-balance'] });
      setFotoReciboConfirmar('');
      setOcrReciboCompania(null);
      setModalConfirmar(false);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al validar entrega');
    },
  });

  const devolverAlChoferMutation = useMutation({
    mutationFn: ({ ticketId, motivo }: { ticketId: number; motivo: string }) =>
      operacionesApi.revertirProcesoViaje(ticketId, {
        nuevoProcesoId: 1,
        motivo: motivo || 'Devuelto desde receptoría para que el chofer agregue o modifique fincas',
      }),
    onSuccess: (data: any) => {
      Swal.fire({
        icon: 'success',
        title: '¡Ticket Devuelto al Chofer!',
        text: data?.message || 'El ticket ha vuelto al estado ABIERTO exitosamente. El chofer ya puede agregar o editar fincas en el recorrido.',
        confirmButtonColor: '#059669',
      });
      queryClient.invalidateQueries({ queryKey: ['despachos-companias'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-viajes-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['controles-rutas-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['viajes-activos-receptoria'] });
      setModalConfirmar(false);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al devolver el ticket al chofer');
    },
  });

  const handleDevolverTicketAlChofer = async (ticketId: number) => {
    const { isConfirmed, value: motivo } = await Swal.fire({
      title: `¿Devolver Ticket #${ticketId} al Chofer?`,
      text: 'El ticket volverá al estado ABIERTO para que el chofer pueda agregar o modificar fincas en el viaje.',
      input: 'text',
      inputLabel: 'Motivo de la devolución (opcional):',
      inputPlaceholder: 'Ej: Faltó registrar fincas o corregir litros...',
      showCancelButton: true,
      confirmButtonText: 'Sí, Devolver al Chofer',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#e11d48',
      cancelButtonColor: '#64748b',
    });

    if (isConfirmed) {
      devolverAlChoferMutation.mutate({
        ticketId,
        motivo: motivo || 'Devuelto desde receptoría para agregar o modificar fincas',
      });
    }
  };

  const forzarEnviarReceptoriaMutation = useMutation({
    mutationFn: (ticketId: number) => operacionesApi.enviarAReceptoria(ticketId, 'Despachado desde Receptoría Web'),
    onSuccess: (data: any) => {
      Swal.fire({
        icon: 'success',
        title: '¡Viaje en Planta!',
        text: data?.message || 'El viaje ha sido recibido en receptoría y ahora está listo para validación y descarga.',
        confirmButtonColor: '#0284c7',
      });
      queryClient.invalidateQueries({ queryKey: ['viajes-activos-receptoria'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-hoy'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al enviar a receptoría');
    },
  });

  const resolverConductorViaje = (viaje: any): string => {
    if (!viaje) return 'Sin asignar';
    const directo =
      viaje._choferNombre ||
      viaje.nombreConductor ||
      viaje.choferNombre ||
      viaje.conductorNombre;
    if (directo && String(directo).trim() && String(directo).trim().toLowerCase() !== 'asignado') {
      return String(directo).trim();
    }
    const cId = Number(viaje.choferId || viaje.usuarioId || 0);
    if (cId > 0) {
      const chMatch = conductores.find((ch: any) => Number(ch.id) === cId);
      if (chMatch?.nombre) return chMatch.nombre;
      const uMatch = usuarios.find((u: any) => Number(u.id) === cId);
      if (uMatch?.nombreCompleto) return uMatch.nombreCompleto;
    }
    const camId = Number(viaje.camionId || 0);
    if (camId > 0) {
      const camMatch = camiones.find((cm: any) => Number(cm.id) === camId);
      if (camMatch?.choferNombre) return camMatch.choferNombre;
    }
    return 'Sin asignar';
  };

  const formatearFechaTicketModal = (viaje: any, despachoRef?: any): string => {
    const raw =
      viaje?.fecha ||
      viaje?.fechaOperacion ||
      viaje?.fechaRegistro ||
      viaje?.createdAt ||
      despachoRef?.fecha ||
      despachoRef?.createdAt ||
      '';
    if (!raw) return 'Sin fecha';
    const str = String(raw).trim();
    const ymd = str.includes('T') ? str.split('T')[0] : str.slice(0, 10);
    const parts = ymd.split('-');
    if (parts.length === 3) {
      const y = Number(parts[0]);
      const m = Number(parts[1]);
      const d = Number(parts[2]);
      if (y > 2000 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        const dt = new Date(y, m - 1, d);
        const diaSem = dt.toLocaleDateString('es-VE', { weekday: 'short' }).replace(/\.$/, '');
        const diaCap = diaSem.charAt(0).toUpperCase() + diaSem.slice(1);
        const dd = String(d).padStart(2, '0');
        const mm = String(m).padStart(2, '0');
        return `${diaCap}, ${dd}/${mm}/${y}`;
      }
    }
    return ymd;
  };

  const handleForzarEnvioReceptoria = async (viaje: any) => {
    const choferNom = resolverConductorViaje(viaje);
    const placa = viaje.camionPlaca || 'Cisterna';
    const lts = viaje._litrosRecogidos ? `${viaje._litrosRecogidos.toLocaleString()} Lts` : '';
    const res = await Swal.fire({
      title: `¿Recibir Cisterna en Planta?`,
      html: `<div style="text-align: left; font-size: 13.5px; line-height: 1.5;">
        <p>Ticket <b>#${viaje.codigoTicket || viaje.id}</b> — Conductor: <b>${choferNom}</b> (${placa})</p>
        ${lts ? `<p style="color: #0284c7; font-weight: 700;">Litros en Cisterna: ${lts}</p>` : ''}
        <div style="background: #eff6ff; border: 1.5px solid #bfdbfe; border-left: 4px solid #0284c7; padding: 10px 12px; border-radius: 8px; margin: 12px 0; color: #1e40af;">
          ℹ️ Se marcará la llegada de la cisterna a Planta / Silos para habilitar la auditoría de fincas y registro de pesaje de inmediato.
        </div>
      </div>`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Sí, Marcar en Planta',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#0284c7',
    });
    if (res.isConfirmed) {
      forzarEnviarReceptoriaMutation.mutate(viaje.id);
    }
  };

  const eliminarEntregaMutation = useMutation({
    mutationFn: (id: number) => operacionesApi.eliminarEntrega(id),
    onSuccess: (data) => {
      toast.success(data.message || 'Entrega eliminada');
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['despachos-companias'] });
      queryClient.invalidateQueries({ queryKey: ['abonos-resumen-semanas'] });
      queryClient.invalidateQueries({ queryKey: ['abonos-despachos-semana'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al eliminar entrega');
    },
  });

  const eliminarDespachoMutation = useMutation({
    mutationFn: (id: number) => operacionesApi.eliminarDespachoCompania(id),
    onSuccess: (data) => {
      toast.success(data.message || 'Despacho eliminado');
      queryClient.invalidateQueries({ queryKey: ['despachos-companias'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['control-rutas'] });
      queryClient.invalidateQueries({ queryKey: ['abonos-resumen-semanas'] });
      queryClient.invalidateQueries({ queryKey: ['abonos-despachos-semana'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al eliminar despacho');
    },
  });

  const handleEliminarDespacho = async (despacho: any) => {
    const nombreComp = despacho.nombreCompania || despacho.companiaNombre || 'Planta';
    const litros = Number(despacho.litrosRecibidosCompania || despacho.litrosConfirmados || despacho.litrosDespachados || 0);
    const confirmed = await confirmDialog({
      title: `¿Eliminar Despacho #${despacho.id}?`,
      html: `Se eliminará el despacho de <strong>${litros.toLocaleString('es-VE')} L</strong> hacia <strong>${nombreComp}</strong> tanto de <b>Salidas / Receptoría</b> como de <b>Abonos Compañías</b>.`,
      confirmButtonText: 'Sí, eliminar despacho',
      danger: true,
    });
    if (confirmed) {
      eliminarDespachoMutation.mutate(Number(despacho.id));
    }
  };

  const abrirModalValidarFincas = (viaje: any, companiaIdFiltro?: number, despachoRef?: any) => {
    // REGLA OBLIGATORIA: Los procesos se respetan (incluso para ADMIN y SUPER ADMIN)
    if (!viajeEstaEnviadoAReceptoria(viaje)) {
      Swal.fire({
        icon: 'warning',
        title: 'Proceso Operativo en Curso',
        html: `<div style="text-align: left; font-size: 13.5px; line-height: 1.5;">
          <p>El conductor <b>${resolverConductorViaje(viaje)}</b> aún se encuentra <b>recolectando en fincas</b> con la cisterna <b>${viaje.camionPlaca || ''}</b>.</p>
          <div style="background: #fffbeb; border: 1.5px solid #fef3c7; border-left: 4px solid #f59e0b; padding: 10px 12px; border-radius: 8px; margin: 12px 0; color: #92400e;">
            ⚠️ <b>Respeto Obligatorio del Proceso:</b><br/>
            Aunque usted sea Administrador, no se puede verificar litros ni descargar en Receptoría mientras el chofer no haya finalizado su recorrido en campo y enviado la cisterna a Planta.
          </div>
          <p style="color: #64748b; font-size: 12px; margin: 0;">
            Una vez el conductor finalice la ruta y despache a Receptoría desde su terminal móvil, se habilitará la recepción de la carga.
          </p>
        </div>`,
        confirmButtonColor: '#0284c7',
        confirmButtonText: 'Entendido',
      });
      return;
    }

    const lts = Number(viaje.totalLitrosRecogidos || viaje.totalLitrosFinca || 0);
    setViajeParaRecibir(viaje);
    setLitrosRecibidosInput(lts);
    setModoRecepcion('DEJAR_EN_RECEPTORIA');
    setRecargaSilosInput(0);
    setDestinosRecarga([
      { id: '1', companiaId: 0, litrosDespachados: lts, tipoLeche: 'VACA', numeroGuiaSADA: '', observacion: '' }
    ]);
    setObsRecepcionInput('');
    setFincasViajeVerificar([]);
    setBusquedaFincasValidar('');
    setCargandoFincasViaje(true);
    setModalValidarFincasTicket(true);

    if (viaje?.id) {
      operacionesApi.getFincasViaje(viaje.id, true)
        .then((fincas) => {
          const list = Array.isArray(fincas) ? fincas : [];
          // En validación de Receptoría: Solo mostrar fincas que tienen litros recolectados (> 0)
          let fincasConLitros = list.filter((f: any) => Number(f.litros ?? f.Litros ?? f.litrosLeche ?? 0) > 0);

          // En 2. SALIDAS: si viene de un despacho a compañía externa, filtrar SOLO las fincas de esa compañía.
          // Si esa compañía no tiene fincas en este ticket (ej. quesera externa), no se valida finca: ir directo a litros despachados y recibo.
          if (companiaIdFiltro && companiaIdFiltro > 0) {
            const idsDeCompania = new Set(
              (fincasCatalogo || [])
                .filter((fc: any) => Number(fc.companiaId) === Number(companiaIdFiltro))
                .map((fc: any) => Number(fc.id))
            );
            let fincasCompania = fincasConLitros.filter((f: any) => idsDeCompania.has(Number(f.fincaId || f.id)));

            // Si hay fincas por separado según tipo de servicio (RUTA vs TRANSPORTE) y el despacho corresponde a un bloque específico, mostrar solo sus fincas
            if (despachoRef && fincasCompania.length > 0) {
              const ltsDespObj = Number(despachoRef.litrosDespachados || despachoRef.LitrosDespachados || 0);
              const idsRutaComp = new Set(
                (fincasCatalogo || [])
                  .filter((fc: any) => Number(fc.tipoServicioId || 1) === 1)
                  .map((fc: any) => Number(fc.id))
              );
              const idsTranspComp = new Set(
                (fincasCatalogo || [])
                  .filter((fc: any) => Number(fc.tipoServicioId) === 2)
                  .map((fc: any) => Number(fc.id))
              );
              const fincasRuta = fincasCompania.filter((f: any) => idsRutaComp.has(Number(f.fincaId || f.id)));
              const fincasTransp = fincasCompania.filter((f: any) => idsTranspComp.has(Number(f.fincaId || f.id)));
              const sumRuta = fincasRuta.reduce((acc: number, f: any) => acc + Number(f.litros ?? f.Litros ?? f.litrosLeche ?? 0), 0);
              const sumTransp = fincasTransp.reduce((acc: number, f: any) => acc + Number(f.litros ?? f.Litros ?? f.litrosLeche ?? 0), 0);
              const obsDesp = String(despachoRef.observaciones || despachoRef.observacion || '').toUpperCase();

              if (fincasRuta.length > 0 && fincasTransp.length > 0) {
                if ((ltsDespObj > 0 && Math.abs(ltsDespObj - sumRuta) <= 1) || obsDesp.includes('RUTA')) {
                  fincasCompania = fincasRuta;
                } else if ((ltsDespObj > 0 && Math.abs(ltsDespObj - sumTransp) <= 1) || obsDesp.includes('TRANSPORTE')) {
                  fincasCompania = fincasTransp;
                }
              }
            }

            if (fincasCompania.length === 0) {
              setModalValidarFincasTicket(false);
              setTicketsFincasValidadas((prev) => new Set(prev).add(viaje.id));
              if (despachoRef) {
                setDespachoSeleccionado(despachoRef);
                setLitrosConfirmadosInput(Number(despachoRef.litrosDespachados || despachoRef.LitrosDespachados || 0));
                setObsConfirmacionInput('');
                setModalConfirmar(true);
              }
              return;
            }
            fincasConLitros = fincasCompania;
            const totalFiltrado = fincasCompania.reduce((acc: number, f: any) => acc + Number(f.litros ?? f.Litros ?? f.litrosLeche ?? 0), 0);
            const totalMostrar = despachoRef ? Number(despachoRef.litrosDespachados || despachoRef.LitrosDespachados || totalFiltrado) : totalFiltrado;
            setViajeParaRecibir((prev: any) => prev ? { ...prev, totalLitrosRecogidos: totalMostrar, totalLitrosFinca: totalMostrar } : prev);
          } else {
            // En 1. ENTRADAS (Receptoría):
            // Si el ticket tiene despachos separados a compañías externas (no unificados todos a Receptoría),
            // validar SOLO las fincas de RUTA (TipoServicioId === 1 / sin companiaId).
            // Si se envió TODO unificado a Receptoría (sin despachos externos), validar RUTA + TRANSPORTE.
            const despachosExternos = despachosCompanias.filter(
              (d: any) => Number(d.controlRutaId) === Number(viaje.id) && !esDespachoReceptoria(d)
            );
            const tieneDespachosExternos = despachosExternos.length > 0;
            if (tieneDespachosExternos) {
              const idsRuta = new Set(
                (fincasCatalogo || [])
                  .filter((fc: any) => Number(fc.tipoServicioId || 1) === 1 && !fc.companiaId)
                  .map((fc: any) => Number(fc.id))
              );
              const fincasRuta = fincasConLitros.filter((f: any) => idsRuta.has(Number(f.fincaId || f.id)));
              if (fincasRuta.length > 0) {
                fincasConLitros = fincasRuta;
              }
              const totalBruto = fincasConLitros.length > 0
                ? list.reduce((acc: number, f: any) => acc + Number(f.litros ?? f.Litros ?? f.litrosLeche ?? 0), 0)
                : Number(viaje.totalLitrosFinca || 0);
              const totalDespachadoExterno = despachosExternos.reduce(
                (acc: number, d: any) => acc + Number(d.litrosDespachados || 0), 0
              );
              const totalNetoReceptoria = Math.max(0, totalBruto - totalDespachadoExterno);
              setViajeParaRecibir((prev: any) => prev ? { ...prev, totalLitrosRecogidos: totalNetoReceptoria, totalLitrosFinca: totalNetoReceptoria } : prev);
              setLitrosRecibidosInput(totalNetoReceptoria);
              setDestinosRecarga([{ id: '1', companiaId: 0, litrosDespachados: totalNetoReceptoria, tipoLeche: 'VACA', numeroGuiaSADA: '', observacion: '' }]);
            }
          }

          setFincasViajeVerificar(fincasConLitros);
          const estViajeCheck = String(viaje?.estado || '').toUpperCase().trim();
          const estDespCheck = String(despachoRef?.estado || '').toUpperCase().trim();
          const yaConfirmadoViaje =
            Number(viaje?.procesoActualId || 1) >= 4 ||
            estViajeCheck === 'FINALIZADO' ||
            estDespCheck === 'ENTREGADO' ||
            estDespCheck === 'CONFIRMADO' ||
            ticketsFincasValidadas.has(viaje.id);
          if (yaConfirmadoViaje) {
            setFincasVerificadasIds(new Set(fincasConLitros.map((f: any, idx: number) => Number(f.id || f.fincaId || idx))));
          } else {
            setFincasVerificadasIds(new Set());
          }
        })
        .catch(() => {
          setFincasViajeVerificar([]);
        })
        .finally(() => {
          setCargandoFincasViaje(false);
        });
    }
  };

  const confirmarValidacionFincas = () => {
    if (!viajeParaRecibir) return;
    if (fincasViajeVerificar.length > 0 && fincasVerificadasIds.size === 0) {
      Swal.fire({
        icon: 'warning',
        title: 'Sin Fincas Seleccionadas',
        text: 'Debe verificar al menos una finca o hacer clic en "Seleccionar Todas las Fincas" para confirmar la concordancia de litros y recibos.',
        confirmButtonColor: '#2563eb',
      });
      return;
    }

    if (fincasViajeVerificar.length > 0 && fincasVerificadasIds.size < fincasViajeVerificar.length) {
      Swal.fire({
        title: 'Validación Parcial de Fincas',
        text: `Ha verificado ${fincasVerificadasIds.size} de ${fincasViajeVerificar.length} fincas. ¿Desea marcar todas como validadas o continuar con las seleccionadas?`,
        icon: 'question',
        showCancelButton: true,
        confirmButtonColor: '#16a34a',
        cancelButtonColor: '#2563eb',
        confirmButtonText: 'Seleccionar TODAS y Continuar',
        cancelButtonText: 'Continuar con seleccionadas',
      }).then((result) => {
        if (result.isConfirmed) {
          setFincasVerificadasIds(new Set(fincasViajeVerificar.map((f: any, idx: number) => Number(f.id || f.fincaId || idx))));
        }
        procederTrasValidacion();
      });
      return;
    }

    procederTrasValidacion();
  };

  const procederTrasValidacion = () => {
    if (!viajeParaRecibir) return;
    setTicketsFincasValidadas((prev) => new Set(prev).add(viajeParaRecibir.id));
    toast.success('¡Litros y Recibos de Fincas Validados Exitosamente!');
    setModalValidarFincasTicket(false);
    if (despachoSeleccionado && Number(despachoSeleccionado.controlRutaId) === Number(viajeParaRecibir.id)) {
      setLitrosConfirmadosInput(Number(despachoSeleccionado.litrosDespachados || (despachoSeleccionado as any).LitrosDespachados || 0));
      setObsConfirmacionInput('');
      setModalConfirmar(true);
    } else {
      setModalVerificarViaje(true);
    }
  };

  const handleDiferirFincaReceptoria = async (f: any) => {
    const rutaId = Number(f.id || 0);
    const maxLitros = Number(f.litros || f.litrosLeche || 0);
    if (!rutaId || maxLitros <= 0) {
      toast.error('No se encontró el registro de ruta de esta finca.');
      return;
    }

    const { value: formValues } = await Swal.fire({
      title: `Diferir Litros — ${f.fincaNombre || f.nombre || 'Finca'}`,
      html: `
        <div style="text-align:left; font-size:13px; color:#475569;">
          <p style="margin-bottom:10px;">
            Suma al volumen del camión en ruta, pero <strong>pospone el pago</strong> para el siguiente ciclo semanal.
          </p>
          <label style="display:block; font-weight:700; margin-bottom:4px;">Litros a diferir (máx. ${maxLitros.toLocaleString()} L):</label>
          <input id="swal-litros-diferir" type="number" min="1" max="${maxLitros}" step="any" value="${maxLitros}" class="swal2-input" style="margin:0 0 10px 0; width:100%;" />
          <label style="display:block; font-weight:700; margin-bottom:4px;">Motivo (opcional):</label>
          <input id="swal-motivo-diferir" type="text" placeholder="Ej: Diferido en Receptoría" class="swal2-input" style="margin:0; width:100%;" />
        </div>
      `,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Diferir Litros',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#d97706',
      preConfirm: () => {
        const ltsEl = document.getElementById('swal-litros-diferir') as HTMLInputElement | null;
        const motEl = document.getElementById('swal-motivo-diferir') as HTMLInputElement | null;
        const val = Number(ltsEl?.value || 0);
        if (!Number.isFinite(val) || val <= 0 || val > maxLitros) {
          Swal.showValidationMessage(`Ingrese un valor entre 1 y ${maxLitros} litros.`);
          return null;
        }
        return { litrosDiferir: val, motivo: motEl?.value?.trim() || 'Diferido desde Receptoría' };
      },
    });

    if (!formValues) return;

    try {
      await operacionesApi.diferirLitros(rutaId, formValues);
      toast.success(`Se difirieron ${formValues.litrosDiferir.toLocaleString()} L para el siguiente ciclo.`);
      setFincasViajeVerificar((prev) =>
        prev.map((item) =>
          Number(item.id) === rutaId
            ? { ...item, esDiferido: true, litrosDiferidos: formValues.litrosDiferir }
            : item
        )
      );
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-hoy'] });
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudieron diferir los litros');
    }
  };

  const handleRevertirDiferirReceptoria = async (f: any) => {
    const rutaId = Number(f.id || 0);
    if (!rutaId) return;
    try {
      await operacionesApi.revertirDiferimiento(rutaId);
      toast.success('Diferimiento revertido a liquidación normal.');
      setFincasViajeVerificar((prev) =>
        prev.map((item) =>
          Number(item.id) === rutaId
            ? { ...item, esDiferido: false, litrosDiferidos: 0 }
            : item
        )
      );
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-hoy'] });
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al revertir diferimiento');
    }
  };

  const abrirModalValidarFincasDesdeDespacho = (despacho: any) => {
    setDespachoSeleccionado(despacho);
    setLitrosConfirmadosInput(Number(despacho.litrosDespachados || (despacho as any).LitrosDespachados || 0));
    setObsConfirmacionInput('');
    const cRutaId = Number(despacho.controlRutaId || 0);
    if (!cRutaId) {
      toast.error('Este despacho no tiene ticket de recolección de ruta vinculado.');
      return;
    }
    const companiaIdDesp = Number(despacho.companiaId || 0);
    const viajeCorrespondiente = {
      ...(viajesActivos.find((v) => v.id === cRutaId) || {
        id: cRutaId,
        fecha: despacho.fecha || despacho.createdAt,
        camionPlaca: despacho.camionPlaca,
        choferNombre: despacho.nombreConductor || (despacho as any).conductorNombre,
        nombreConductor: despacho.nombreConductor || (despacho as any).conductorNombre,
        totalLitrosRecogidos: despacho.litrosDespachados,
        procesoActualId: 3,
        estado: 'RECEPCIONADO',
        nombreCompaniaDestino: despacho.nombreCompania || (despacho as any).companiaNombre,
      }),
      nombreCompaniaDestino: despacho.nombreCompania || (despacho as any).companiaNombre,
    };
    abrirModalValidarFincas(viajeCorrespondiente, companiaIdDesp, despacho);
  };

  const abrirModalVerificarViaje = (viaje: any) => {
    // REGLA OBLIGATORIA: Los procesos se respetan (incluso para ADMIN y SUPER ADMIN)
    if (!viajeEstaEnviadoAReceptoria(viaje)) {
      Swal.fire({
        icon: 'warning',
        title: 'Proceso Operativo en Curso',
        html: `<div style="text-align: left; font-size: 13.5px; line-height: 1.5;">
          <p>El conductor <b>${resolverConductorViaje(viaje)}</b> aún se encuentra <b>recolectando en fincas</b> con la cisterna <b>${viaje.camionPlaca || ''}</b>.</p>
          <div style="background: #fffbeb; border: 1.5px solid #fef3c7; border-left: 4px solid #f59e0b; padding: 10px 12px; border-radius: 8px; margin: 12px 0; color: #92400e;">
            ⚠️ <b>Respeto Obligatorio del Proceso:</b><br/>
            Aunque usted sea Administrador, no se puede verificar litros ni descargar en Receptoría mientras el chofer no haya finalizado su recorrido en campo y enviado la cisterna a Planta.
          </div>
          <p style="color: #64748b; font-size: 12px; margin: 0;">
            Una vez el conductor finalice la ruta y despache a Receptoría desde su terminal móvil, se habilitará la recepción de la carga.
          </p>
        </div>`,
        confirmButtonColor: '#0284c7',
        confirmButtonText: 'Entendido',
      });
      return;
    }

    // Si aún no se han validado las fincas de este viaje, redirigir primero a la validación de fincas
    if (!ticketsFincasValidadas.has(viaje.id)) {
      abrirModalValidarFincas(viaje);
      return;
    }

    const lts = Number(viaje.totalLitrosRecogidos || viaje.totalLitrosFinca || 0);
    setViajeParaRecibir(viaje);
    setLitrosRecibidosInput(lts);
    setModoRecepcion('DEJAR_EN_RECEPTORIA');
    setRecargaSilosInput(0);
    setDestinosRecarga([
      { id: '1', companiaId: 0, litrosDespachados: lts, tipoLeche: 'VACA', numeroGuiaSADA: '', observacion: '' }
    ]);
    setObsRecepcionInput('');
    setModalVerificarViaje(true);

    if (viaje?.id) {
      setCargandoFincasViaje(true);
      operacionesApi.getFincasViaje(viaje.id, true)
        .then((fincas) => {
          const list = Array.isArray(fincas) ? fincas : [];
          let fincasConLitros = list.filter((f: any) => Number(f.litros ?? f.Litros ?? f.litrosLeche ?? 0) > 0);
          const tieneDespachosExternos = despachosCompanias.some(
            (d: any) => Number(d.controlRutaId) === Number(viaje.id) && !esDespachoReceptoria(d)
          );
          if (tieneDespachosExternos) {
            const idsRuta = new Set(
              (fincasCatalogo || [])
                .filter((fc: any) => Number(fc.tipoServicioId || 1) === 1 && !fc.companiaId)
                .map((fc: any) => Number(fc.id))
            );
            const fincasRuta = fincasConLitros.filter((f: any) => idsRuta.has(Number(f.fincaId || f.id)));
            if (fincasRuta.length > 0) {
              fincasConLitros = fincasRuta;
              const totalRuta = fincasRuta.reduce((acc: number, f: any) => acc + Number(f.litros ?? f.Litros ?? f.litrosLeche ?? 0), 0);
              setViajeParaRecibir((prev: any) => prev ? { ...prev, totalLitrosRecogidos: totalRuta, totalLitrosFinca: totalRuta } : prev);
              setLitrosRecibidosInput(totalRuta);
              setDestinosRecarga([{ id: '1', companiaId: 0, litrosDespachados: totalRuta, tipoLeche: 'VACA', numeroGuiaSADA: '', observacion: '' }]);
            }
          }
          setFincasViajeVerificar(fincasConLitros);
          setFincasVerificadasIds(new Set(fincasConLitros.map((f: any, idx: number) => Number(f.id || f.fincaId || idx))));
        })
        .catch(() => {
          setFincasViajeVerificar([]);
        })
        .finally(() => {
          setCargandoFincasViaje(false);
        });
    }
  };

  const recibirViajeMutation = useMutation({
    mutationFn: async () => {
      if (!viajeParaRecibir) return;
      if (fincasViajeVerificar.length > 0 && !ticketsFincasValidadas.has(viajeParaRecibir.id) && fincasVerificadasIds.size < fincasViajeVerificar.length) {
        throw new Error('Debe validar y confirmar los litros y recibos de las fincas del ticket antes de finalizar la recepción.');
      }
      if (!todosTiposConfirmados) {
        throw new Error('Debe confirmar los litros recibidos de cada tipo de leche por separado antes de continuar.');
      }
      const ltsVacaSend = desgloseCampoTicket.tieneVaca ? Math.round(Number(litrosRecibidosVaca || 0)) : 0;
      const ltsBufalaSend = desgloseCampoTicket.tieneBufala ? Math.round(Number(litrosRecibidosBufala || 0)) : 0;
      const ltsAcidaSend = desgloseCampoTicket.tieneAcida ? Math.round(Number(litrosRecibidosAcida || 0)) : 0;
      const desgloseTransporteSend = desgloseCampoTicket.gruposTransporte
        .map((g) => ({
          companiaId: g.companiaId > 0 ? g.companiaId : undefined,
          companiaNombre: g.companiaNombre,
          tipoLeche: g.tipoLeche,
          litrosCampo: Math.round(g.campo),
          litrosRecibidos: Math.round(Number(litrosRecibidosTransporte[g.key] || 0)),
        }))
        .filter((x) => x.litrosRecibidos > 0);
      const totalTransporteSend = desgloseTransporteSend.reduce((acc, x) => acc + x.litrosRecibidos, 0);
      const totalSend = ltsVacaSend + ltsBufalaSend + ltsAcidaSend + totalTransporteSend;

      const payload: any = {
        litrosRecibidos: totalSend,
        litrosRecibidosVaca: ltsVacaSend > 0 ? ltsVacaSend : undefined,
        litrosRecibidosBufala: ltsBufalaSend > 0 ? ltsBufalaSend : undefined,
        litrosRecibidosAcida: ltsAcidaSend > 0 ? ltsAcidaSend : undefined,
        desgloseTransporte: desgloseTransporteSend.length > 0 ? desgloseTransporteSend : undefined,
        accion: modoRecepcion,
        tipoLeche: desgloseCampoTicket.esMixto ? 'MIXTO' : tipoLecheRecepcion,
        litrosCargadosAdicional: modoRecepcion === 'RECARGAR_Y_DESPACHAR' ? Math.round(Number(recargaSilosInput)) : 0,
        observacion: obsRecepcionInput,
        fotoExamenLeche: fotoExamenTicket || undefined,
        fotoReciboReceptoria: fotoReciboTicket || undefined,
      };
      if (modoRecepcion === 'RECARGAR_Y_DESPACHAR') {
        const dests = destinosRecarga
          .filter((d) => d.companiaId > 0 && Number(d.litrosDespachados) > 0)
          .map((d) => ({
            companiaId: d.companiaId,
            litrosDespachados: Math.round(Number(d.litrosDespachados)),
            litros: Math.round(Number(d.litrosDespachados)),
            tipoLeche: d.tipoLeche || 'VACA',
            numeroGuiaSADA: d.numeroGuiaSADA || '',
            observacion: d.observacion || '',
          }));

        if (dests.length === 0) {
          throw new Error('Debe especificar al menos una planta o compañía de destino con litros mayores a 0.');
        }
        payload.destinos = dests;
      }
      return await operacionesApi.recibirEnReceptoria(viajeParaRecibir.id, payload);
    },
    onSuccess: () => {
      toast.success(
        modoRecepcion === 'RECARGAR_Y_DESPACHAR'
          ? '¡Recepción verificada y Despacho a Compañía emitido exitosamente!'
          : '¡Leche descargada en Silos y viaje finalizado con éxito!'
      );
      queryClient.invalidateQueries({ queryKey: ['viajes-activos-receptoria'] });
      queryClient.invalidateQueries({ queryKey: ['despachos-companias'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
      queryClient.invalidateQueries({ queryKey: ['receptoria-balance'] });
      queryClient.invalidateQueries({ queryKey: ['rutas-hoy'] });
      setModalVerificarViaje(false);
      setViajeParaRecibir(null);
      setFotoExamenTicket('');
      setFotoReciboTicket('');
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || err.message || 'Error al procesar la recepción');
    }
  });

  // Clasificador de proceso por entrega (declarado antes de los useMemo que lo invocan)
  const clasificarEntrega = (e: any) => {
    const compNom = (e.companiaNombre || '').toUpperCase();
    const obs = (e.observacion || '').toUpperCase();
    const numLitros = Number(e.litros || e.Litros || 0);

    const ticketId = e.controlRutaId || null;
    let ctrlCompId = null;
    if (e.observacion) {
      const matchCtrl = e.observacion.match(/Control\s*Compañ[íi]as\s*#?(\d+)/i) || e.observacion.match(/Ctrl\s*#?(\d+)/i);
      if (matchCtrl) ctrlCompId = parseInt(matchCtrl[1], 10);
    }

    if (((compNom.includes('RECEPTORIA') || compNom.includes('RECEPTORÍA')) && numLitros < 0) || obs.includes('SALIDA DESDE RECEPTORÍA')) {
      return {
        tipo: 'SALIDA_RECEPTORIA',
        label: 'Salida Receptoría',
        subLabel: 'Descarga de Tanque',
        icono: 'fa-solid fa-arrow-up-from-bracket',
        badgeBg: '#fff7ed',
        badgeColor: '#c2410c',
        badgeBorder: '#fed7aa',
        rowBg: 'rgba(255, 247, 237, 0.65)',
        borderLeft: '#ea580c',
        titleColor: '#c2410c',
        litrosColor: '#dc2626',
        ticketId,
        ctrlCompId,
      };
    }

    if ((compNom.includes('RECEPTORIA') || compNom.includes('RECEPTORÍA')) && numLitros >= 0) {
      return {
        tipo: 'INGRESO_RECEPTORIA',
        label: 'Ingreso Receptoría',
        subLabel: 'Recepción en Tanque',
        icono: 'fa-solid fa-warehouse',
        badgeBg: '#f0f9ff',
        badgeColor: '#0284c7',
        badgeBorder: '#bae6fd',
        rowBg: 'rgba(240, 249, 255, 0.65)',
        borderLeft: '#0284c7',
        titleColor: '#0369a1',
        litrosColor: '#0284c7',
        ticketId,
        ctrlCompId,
      };
    }

    if (e.controlRutaId != null && !obs.includes('CONTROL COMPAÑÍAS') && !obs.includes('DESPACHADO DESDE RECEPTOR')) {
      return {
        tipo: 'DIRECTO_FINCA_COMPANIA',
        label: 'Directo Finca ➔ Planta',
        subLabel: 'Ruta Directa',
        icono: 'fa-solid fa-route',
        badgeBg: '#ecfdf5',
        badgeColor: '#059669',
        badgeBorder: '#a7f3d0',
        rowBg: 'rgba(236, 253, 245, 0.65)',
        borderLeft: '#10b981',
        titleColor: '#047857',
        litrosColor: '#059669',
        ticketId,
        ctrlCompId,
      };
    }

    return {
      tipo: 'LLEGADA_COMPANIA',
      label: 'Llegada a Planta',
      subLabel: 'Recepción en Compañía',
      icono: 'fa-solid fa-building-circle-check',
      badgeBg: '#faf5ff',
      badgeColor: '#7c3aed',
      badgeBorder: '#ddd6fe',
      rowBg: 'rgba(250, 245, 255, 0.65)',
      borderLeft: '#9333ea',
      titleColor: '#6d28d9',
      litrosColor: '#7c3aed',
      ticketId,
      ctrlCompId,
    };
  };

  // Cálculo de totales y balance (Entradas '+' vs Salidas '-')
  const totalLitrosRuta = useMemo(() => {
    return rutasHoy.reduce((acc, r) => acc + Number(r.litros || r.Litros || 0), 0);
  }, [rutasHoy]);

  const esCompaniaReceptoria = (item: any) => {
    if (!item) return false;
    if (esReceptoriaPrincipal(item)) return true;
    const cId = Number(item.companiaId ?? item.CompaniaId ?? 0);
    const nom = String(item.companiaNombre ?? item.nombreCompania ?? item.nombre ?? '').toUpperCase().trim();
    const compCat = companias.find(
      (c) => (cId > 0 && Number(c.id) === cId) || (nom && String(c.nombre || '').toUpperCase().trim() === nom)
    );
    if (compCat && esReceptoriaPrincipal(compCat)) return true;
    return esReceptoriaPrincipal(nom);
  };

  const esSalidaMovimiento = (e: any) => {
    const tipo = clasificarEntrega(e).tipo;
    if (tipo === 'SALIDA_RECEPTORIA') return true;
    if (tipo === 'LLEGADA_COMPANIA') {
      // Si la recepción es en la propia Planta Matriz / Receptoría (ej: CAMPO VERDE), es ENTRADA (+); si es planta externa (ej: Flor de Aragua), es SALIDA (-)
      return !esCompaniaReceptoria(e);
    }
    return false;
  };

  const totalEntradasReceptoria = useMemo(() => {
    return entregasHoy.reduce((acc, e) => {
      if (esSalidaMovimiento(e)) return acc;
      return acc + Math.abs(Number(e.litros || e.Litros || 0));
    }, 0);
  }, [entregasHoy, companias]);

  const totalSalidasReceptoria = useMemo(() => {
    return entregasHoy.reduce((acc, e) => {
      if (!esSalidaMovimiento(e)) return acc;
      return acc + Math.abs(Number(e.litros || e.Litros || 0));
    }, 0);
  }, [entregasHoy, companias]);

  const totalLitrosReceptoria = totalEntradasReceptoria - totalSalidasReceptoria;
  const diferenciaBalance = totalEntradasReceptoria - totalSalidasReceptoria;
  const pctMermaGlobal = totalEntradasReceptoria > 0 ? (Math.abs(diferenciaBalance) / totalEntradasReceptoria) * 100 : 0;

  // Filtrado y ordenamiento de la tabla
  const entregasFiltradas = useMemo(() => {
    let items = entregasHoy.slice();

    if (filtroMovimientoTabla === 'ENTRADAS') {
      items = items.filter((e) => !esSalidaMovimiento(e));
    } else if (filtroMovimientoTabla === 'SALIDAS') {
      items = items.filter((e) => esSalidaMovimiento(e));
    }

    if (filtroChoferTabla) {
      items = items.filter((e) =>
        (e.conductorNombre || '').toLowerCase().includes(filtroChoferTabla.toLowerCase())
      );
    }

    if (filtroCompaniaTabla) {
      items = items.filter((e) =>
        (e.companiaNombre || '').toLowerCase().includes(filtroCompaniaTabla.toLowerCase())
      );
    }

    if (busquedaTabla.trim()) {
      const term = busquedaTabla.toLowerCase().trim();
      items = items.filter((e) =>
        (e.companiaNombre || '').toLowerCase().includes(term) ||
        (e.conductorNombre || '').toLowerCase().includes(term) ||
        (e.observacion || '').toLowerCase().includes(term) ||
        (e.litros?.toString() || '').includes(term)
      );
    }

    items.sort((a, b) => {
      let valA: any = a[sortColumn];
      let valB: any = b[sortColumn];
      if (sortColumn === 'litros') {
        valA = Number(a.litros || 0);
        valB = Number(b.litros || 0);
      } else if (sortColumn === 'fecha') {
        valA = String(a.fecha || '').split('T')[0];
        valB = String(b.fecha || '').split('T')[0];
      }
      if (valA === valB) {
        const ticketA = Number(a.controlRutaId || a.despachoId || a.id || 0);
        const ticketB = Number(b.controlRutaId || b.despachoId || b.id || 0);
        return sortAsc ? ticketA - ticketB : ticketB - ticketA;
      }
      if (valA == null) return 1;
      if (valB == null) return -1;
      return sortAsc ? (valA > valB ? 1 : -1) : (valA < valB ? 1 : -1);
    });

    return items;
  }, [entregasHoy, companias, filtroMovimientoTabla, filtroChoferTabla, filtroCompaniaTabla, busquedaTabla, sortColumn, sortAsc]);

  const totalFiltradoLts = useMemo(() => {
    return entregasFiltradas.reduce((acc, e) => {
      const val = Math.abs(Number(e.litros || e.Litros || 0));
      return acc + (esSalidaMovimiento(e) ? -val : val);
    }, 0);
  }, [entregasFiltradas]);

  const totalPages = Math.max(1, Math.ceil(entregasFiltradas.length / (pageSize === -1 ? 999999 : pageSize)));
  const entregasPaginadas = useMemo(() => {
    if (pageSize === -1) return entregasFiltradas;
    const start = (currentPage - 1) * pageSize;
    return entregasFiltradas.slice(start, start + pageSize);
  }, [entregasFiltradas, currentPage, pageSize]);

  // Lista dinámica de choferes y compañías que tienen entregas hoy
  const choferesUnicosHoy = useMemo(() => {
    const set = new Set<string>();
    entregasHoy.forEach((e) => {
      if (e.conductorNombre) set.add(e.conductorNombre.trim());
    });
    return Array.from(set).sort();
  }, [entregasHoy]);

  const companiasUnicasHoy = useMemo(() => {
    const set = new Set<string>();
    entregasHoy.forEach((e) => {
      if (e.companiaNombre) set.add(e.companiaNombre.trim());
    });
    return Array.from(set).sort();
  }, [entregasHoy]);

  const filtroChoferOptions = useMemo(() => [
    { value: '', label: 'TODOS LOS CHOFERES' },
    ...choferesUnicosHoy.map((c) => ({ value: c, label: c }))
  ], [choferesUnicosHoy]);

  const filtroCompaniaOptions = useMemo(() => [
    { value: '', label: 'TODAS LAS COMPAÑÍAS' },
    ...companiasUnicasHoy.map((cp) => ({ value: cp, label: cp }))
  ], [companiasUnicasHoy]);

  const esDespachoReceptoria = (d: any): boolean => {
    if (!d) return false;
    if (esReceptoriaPrincipal(d)) return true;
    const nomDest = String(d?.companiaNombre || d?.nombreCompania || d?.destino || '').toUpperCase().trim();
    const compId = Number(d?.companiaId || 0);
    const compCatalogo = companias.find(
      (c) => (compId > 0 && Number(c.id) === compId) || (nomDest && String(c.nombre || '').toUpperCase().trim() === nomDest)
    );
    if (compCatalogo && esReceptoriaPrincipal(compCatalogo)) return true;
    return esReceptoriaPrincipal(nomDest);
  };

  const esEntradaReceptoriaValida = (v: any): boolean => {
    if (!esTicketVisibleEnReceptoria(v)) return false;
    const tienePorcionReceptoria = despachosCompanias.some(
      (d: any) => Number(d.controlRutaId) === Number(v.id) && esDespachoReceptoria(d)
    );
    const tipoDest = String(v.tipoDestino || '').toUpperCase().trim();
    if (tipoDest === 'COMPANIA_DIRECTA' && !tienePorcionReceptoria) return false;
    const totalDespachadoDirecto = despachosCompanias
      .filter((d: any) => Number(d.controlRutaId) === Number(v.id) && !esDespachoReceptoria(d))
      .reduce((acc: number, d: any) => acc + Number(d.litrosDespachados || 0), 0);
    const litrosFinca = Number(v.totalLitrosFinca || 0);
    if (litrosFinca > 0 && totalDespachadoDirecto >= litrosFinca) return false;
    return true;
  };

  // Conteos globales reactivos para badges y filtros (excluye tickets abiertos en ruta y entregas directas a compañía)
  const conteosEntradas = useMemo(() => {
    let total = 0;
    let enSilos = 0;
    let recepcionadas = 0;
    let porConfirmar = 0;

    viajesActivos.forEach((v: any) => {
      if (!esEntradaReceptoriaValida(v)) return;
      if (filtroFecha) {
        const fechaTicket = v.fecha ? v.fecha.split('T')[0] : (v.createdAt ? v.createdAt.split('T')[0] : '');
        if (fechaTicket && fechaTicket !== filtroFecha) return;
      }
      const procId = Number(v.procesoActualId || 1);
      const est = String(v.estado || '').toUpperCase().trim();
      const isConfirmadoFin = procId >= 4 || est === 'FINALIZADO';

      total++;
      if (!isConfirmadoFin) porConfirmar++;
      if (isConfirmadoFin || est === 'RECEPCIONADO' || Number(v.litrosRecibidosReceptoria || v.totalLitrosReceptoria || 0) > 0) {
        recepcionadas++;
      } else {
        enSilos++;
      }
    });

    return { total, enSilos, recepcionadas, porConfirmar };
  }, [viajesActivos, despachosCompanias, filtroFecha]);

  const conteosSalidas = useMemo(() => {
    let total = 0;
    let enTransito = 0;
    let finalizadas = 0;

    despachosCompanias.forEach((d: any) => {
      if (esDespachoReceptoria(d)) return;
      if (filtroFecha) {
        const fechaDesp = d.fecha ? d.fecha.split('T')[0] : (d.createdAt ? d.createdAt.split('T')[0] : '');
        if (fechaDesp && fechaDesp !== filtroFecha) return;
      }
      const estadoNorm = (d.estado || '').toUpperCase().trim();
      const isFin = estadoNorm === 'FINALIZADO' || estadoNorm === 'CERRADO' || estadoNorm === 'DESPACHO' || Number(d.litrosRecibidosCompania || d.litrosConfirmados || 0) > 0;
      total++;
      if (isFin) {
        finalizadas++;
      } else {
        enTransito++;
      }
    });

    return { total, enTransito, finalizadas };
  }, [despachosCompanias, filtroFecha]);

  // Bandeja 1: Camiones en espera (Entradas a Planta / Receptoría — solo tickets enviados a receptoría, excluyendo entregas 100% directas a compañía)
  const camionesEnEspera = useMemo(() => {
    return viajesActivos
      .filter((v: any) => {
        // 0. Excluir estrictamente tickets abiertos en ruta o 100% entregados directo a compañía
        if (!esEntradaReceptoriaValida(v)) {
          return false;
        }

        // 1. Filtro estricto de Fecha
        if (filtroFecha) {
          const fechaTicket = v.fecha ? v.fecha.split('T')[0] : (v.createdAt ? v.createdAt.split('T')[0] : '');
          if (fechaTicket && fechaTicket !== filtroFecha) {
            return false;
          }
        }

        const procId = Number(v.procesoActualId || 1);
        const est = String(v.estado || '').toUpperCase().trim();
        const isRecepcionado = procId >= 4 || est === 'FINALIZADO' || est === 'RECEPCIONADO' || Number(v.litrosRecibidosReceptoria || v.totalLitrosReceptoria || 0) > 0;

        // 2. Sub-filtro de Entradas
        if (subFiltroEntradas === 'EN_SILOS') {
          if (isRecepcionado) return false;
        } else if (subFiltroEntradas === 'RECEPCIONADAS') {
          if (!isRecepcionado) return false;
        }

        // 3. Filtro por Búsqueda Rápida
        if (busquedaBandeja.trim()) {
          const q = busquedaBandeja.toLowerCase().trim();
          const placa = (v.camionPlaca || '').toLowerCase();
          const chofer = (v.nombreConductor || v.choferNombre || '').toLowerCase();
          const ruta = (v.rutaLogisticaNombre || v.rutasLogisticasNombres || '').toLowerCase();
          const ticketId = String(v.id || '');
          const codTicket = (v.codigoTicket || '').toLowerCase();
          const matches = placa.includes(q) || chofer.includes(q) || ruta.includes(q) || ticketId.includes(q) || codTicket.includes(q);
          if (!matches) return false;
        }

        return true;
      })
      .map((v: any) => {
        const fincasT = fincasTicketsMap[v.id] || [];
        const ltsFincas = fincasT.reduce((acc: number, f: any) => acc + Number(f.litros || f.Litros || f.litrosLeche || 0), 0);
        const ltsBackend = Number(v.totalLitrosFinca ?? v.totalLitrosRecogidos ?? (v as any).totalLitros ?? 0);
        const totalBrutoTicket = ltsBackend > 0 ? ltsBackend : ltsFincas;
        const despachosExternosTicket = despachosCompanias
          .filter((d: any) => Number(d.controlRutaId) === Number(v.id) && !esDespachoReceptoria(d));
        const totalDespachadoExterno = despachosExternosTicket
          .reduce((acc: number, d: any) => acc + Number(d.litrosDespachados || 0), 0);
        const litrosRecogidos = totalDespachadoExterno > 0
          ? Math.max(0, totalBrutoTicket - totalDespachadoExterno)
          : totalBrutoTicket;

        const choferObj = conductores.find((ch: any) => ch.id === (v.choferId || v.usuarioId) || (ch.nombre && v.nombreConductor && ch.nombre.trim().toUpperCase() === v.nombreConductor.trim().toUpperCase()));
        const choferNombre = v.nombreConductor || v.choferNombre || (v as any).conductorNombre || choferObj?.nombre || usuarios.find(u => u.id === (v.usuarioId || v.choferId))?.nombreCompleto || 'Sin asignar';

        const fincasSoloRuta = totalDespachadoExterno > 0
          ? fincasT.filter((f: any) => {
              const fc = (fincasCatalogo || []).find((x: any) => Number(x.id) === Number(f.fincaId || f.id));
              return !fc || (Number(fc.tipoServicioId || 1) === 1 && !fc.companiaId);
            })
          : fincasT;
        const totalParadas = fincasSoloRuta.length > 0 ? fincasSoloRuta.length : Number((v as any).totalFincas || v.fincasPlanificadasIds?.length || 0);

        return {
          ...v,
          _litrosRecogidos: litrosRecogidos,
          _choferNombre: choferNombre,
          _totalParadas: totalParadas,
          _fincas: fincasSoloRuta,
        };
      })
      .sort((a: any, b: any) => {
        const confA = Number(a.procesoActualId || 1) >= 4 || String(a.estado || '').toUpperCase().trim() === 'FINALIZADO';
        const confB = Number(b.procesoActualId || 1) >= 4 || String(b.estado || '').toUpperCase().trim() === 'FINALIZADO';
        if (confA !== confB) return confA ? 1 : -1;
        return Number(b.id || 0) - Number(a.id || 0);
      });
  }, [viajesActivos, filtroFecha, subFiltroEntradas, busquedaBandeja, fincasTicketsMap, conductores, usuarios, despachosCompanias, fincasCatalogo, companias]);

  // Bandeja 2: Salidas a queseras (En espera de verificación en planta)
  const salidasTransito = useMemo(() => {
    if (subFiltroSalidas === 'FINALIZADAS') return [];

    return despachosCompanias.filter((d) => {
      if (esDespachoReceptoria(d)) return false;
      // 1. Filtro estricto de Fecha
      if (filtroFecha) {
        const fechaDesp = d.fecha ? d.fecha.split('T')[0] : (d.createdAt ? d.createdAt.split('T')[0] : '');
        if (fechaDesp && fechaDesp !== filtroFecha) {
          return false;
        }
      }

      const estadoNorm = (d.estado || '').toUpperCase().trim();
      if (estadoNorm === 'FINALIZADO' || estadoNorm === 'CERRADO' || estadoNorm === 'DESPACHO') {
        return false;
      }

      const enTransito = (
        estadoNorm === 'EN VIA' ||
        estadoNorm === 'EN_VIA' ||
        estadoNorm === 'EN_TRANSITO' ||
        estadoNorm === 'POR VERIFICACIÓN' ||
        estadoNorm === 'POR VERIFICACION' ||
        estadoNorm === 'PENDIENTE' ||
        (!d.litrosRecibidosCompania && estadoNorm !== 'FINALIZADO' && estadoNorm !== 'CERRADO')
      );

      if (!enTransito) return false;

      // Filtro por Búsqueda Rápida
      if (busquedaBandeja.trim()) {
        const q = busquedaBandeja.toLowerCase().trim();
        const placa = (d.camionPlaca || '').toLowerCase();
        const chofer = (d.nombreConductor || d.choferNombre || '').toLowerCase();
        const compania = (d.nombreCompania || d.companiaNombre || '').toLowerCase();
        const guia = (d.numeroGuiaSADA || '').toLowerCase();
        const idSalida = String(d.id || '');
        const idTicket = String(d.controlRutaId || '');
        const matches = placa.includes(q) || chofer.includes(q) || compania.includes(q) || guia.includes(q) || idSalida.includes(q) || idTicket.includes(q);
        if (!matches) return false;
      }

      return true;
    });
  }, [despachosCompanias, filtroFecha, subFiltroSalidas, busquedaBandeja, companias]);

  // Bandeja 2.1: Salidas confirmadas y finalizadas
  const salidasFinalizadas = useMemo(() => {
    if (subFiltroSalidas === 'EN_TRANSITO') return [];

    return despachosCompanias.filter((d) => {
      if (esDespachoReceptoria(d)) return false;
      // 1. Filtro estricto de Fecha
      if (filtroFecha) {
        const fechaDesp = d.fecha ? d.fecha.split('T')[0] : (d.createdAt ? d.createdAt.split('T')[0] : '');
        if (fechaDesp && fechaDesp !== filtroFecha) {
          return false;
        }
      }

      const estadoNorm = (d.estado || '').toUpperCase().trim();
      const finalizada = (
        estadoNorm === 'FINALIZADO' ||
        estadoNorm === 'CERRADO' ||
        estadoNorm === 'DESPACHO' ||
        Number(d.litrosRecibidosCompania || d.litrosConfirmados || 0) > 0
      );

      if (!finalizada) return false;

      // Filtro por Búsqueda Rápida
      if (busquedaBandeja.trim()) {
        const q = busquedaBandeja.toLowerCase().trim();
        const placa = (d.camionPlaca || '').toLowerCase();
        const chofer = (d.nombreConductor || d.choferNombre || '').toLowerCase();
        const compania = (d.nombreCompania || d.companiaNombre || '').toLowerCase();
        const guia = (d.numeroGuiaSADA || '').toLowerCase();
        const idSalida = String(d.id || '');
        const idTicket = String(d.controlRutaId || '');
        const matches = placa.includes(q) || chofer.includes(q) || compania.includes(q) || guia.includes(q) || idSalida.includes(q) || idTicket.includes(q);
        if (!matches) return false;
      }

      return true;
    });
  }, [despachosCompanias, filtroFecha, subFiltroSalidas, busquedaBandeja, companias]);

  const handleCambiarVista = (val: string) => {
    setFiltroEstado(val);
    if (val === 'TODOS') {
      setSegmentoActivo('ENTRADAS');
      setSubFiltroEntradas('TODAS');
      setSubFiltroSalidas('TODAS');
    } else if (val === 'EN_ESPERA' || val === 'ENTRADAS_ESPERA') {
      setSegmentoActivo('ENTRADAS');
      setSubFiltroEntradas('EN_SILOS');
    } else if (val === 'RECEPCIONADO' || val === 'ENTRADAS_RECIBIDAS') {
      setSegmentoActivo('ENTRADAS');
      setSubFiltroEntradas('RECEPCIONADAS');
    } else if (val === 'EN_VIA' || val === 'SALIDAS_VIA') {
      setSegmentoActivo('SALIDAS');
      setSubFiltroSalidas('EN_TRANSITO');
    } else if (val === 'DESPACHO' || val === 'SALIDAS_ENTREGADAS') {
      setSegmentoActivo('SALIDAS');
      setSubFiltroSalidas('FINALIZADAS');
    }
  };

  return (
    <section id="tab-receptoria" className="tab-content" style={{ display: 'block' }}>
      {/* CABECERA LIMPIA CON 2 CTAS PRINCIPALES EN EL HEADER */}
      <div
        className="view-header"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          marginBottom: '14px',
        }}
      >
        <div>
          <h1 className="view-title" style={{ margin: 0 }}>Control de Receptoría</h1>
          <p className="view-subtitle" style={{ margin: '2px 0 0 0' }}>
            Recepción en silos, entradas de terceros y despachos a compañías
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => navigate('/balance')}
            className="btn btn-outline"
            style={{ height: '36px', padding: '0 12px', fontSize: '12px', fontWeight: 700, borderRadius: '8px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            title="Ir al cierre volumétrico y merma en Balance de Leche"
          >
            <i className="fa-solid fa-scale-balanced text-cyan-600"></i> Balance <i className="fa-solid fa-arrow-up-right-from-square text-[10px] opacity-60"></i>
          </button>

          {canCreateEntregas && (
            <button
              type="button"
              onClick={() => {
                setEditandoEntradaTerceroId(null);
                setFormEntradaTercero({
                  fecha: filtroFecha || hoyStr,
                  fincaId: 0,
                  crearFincaNueva: false,
                  nuevaFincaNombre: '',
                  nuevaFincaPropietario: '',
                  nuevaFincaPrecioLitro: '',
                  tipoLeche: 'VACA',
                  litros: '',
                  observacion: '',
                });
                setModalEntradaTercero(true);
              }}
              style={{
                height: '36px',
                fontWeight: 800,
                fontSize: '12.5px',
                background: 'linear-gradient(135deg, #059669, #047857)',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                padding: '0 14px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 2px 8px rgba(5,150,105,0.28)',
                cursor: 'pointer',
              }}
            >
              <i className="fa-solid fa-plus-circle"></i> Entrada Tercero
            </button>
          )}
          {canCreateEntregas && (
            <button
              type="button"
              onClick={() => setModalNuevoDespacho(true)}
              style={{
                height: '36px',
                fontWeight: 800,
                fontSize: '12.5px',
                background: 'linear-gradient(135deg, #9333ea, #7e22ce)',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                padding: '0 14px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 2px 8px rgba(147,51,234,0.28)',
                cursor: 'pointer',
              }}
            >
              <i className="fa-solid fa-truck-arrow-right"></i> Salida / Envío
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: ['receptoria-hoy'] });
              queryClient.invalidateQueries({ queryKey: ['rutas-hoy'] });
              queryClient.invalidateQueries({ queryKey: ['despachos-companias'] });
              queryClient.invalidateQueries({ queryKey: ['viajes-activos-receptoria'] });
            }}
            style={{
              height: '36px',
              width: '36px',
              background: '#ffffff',
              color: '#334155',
              border: '1px solid #cbd5e1',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '8px',
              cursor: 'pointer',
            }}
            title="Actualizar bandejas de Receptoría"
          >
            <i className="fa-solid fa-arrows-rotate"></i>
          </button>
        </div>
      </div>

      {/* SECCIÓN BANDEJAS ACTIVAS EN RECEPTORÍA */}
      <div id="seccionBandejasReceptoria" style={{ marginBottom: '20px' }}>
        {/* BARRA ÚNICA DE FILTROS (FECHA + BUSCADOR + RESUMEN DEL DÍA) */}
        <div
          className="content-card"
          style={{
            marginBottom: '12px',
            padding: '10px 14px',
            borderRadius: '10px',
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <input
              type="date"
              id="filtroFechaBandejaReceptoria"
              className="form-input"
              value={filtroFecha}
              onChange={(e) => setFiltroFecha(e.target.value)}
              style={{ height: '34px', fontSize: '12.5px', width: '138px', borderRadius: '8px', border: '1.5px solid #cbd5e1' }}
            />
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => setFiltroFecha(hoyStr)}
              title="Ver fecha de hoy"
              style={{ height: '34px', padding: '0 10px', fontSize: '12px', fontWeight: 700, borderRadius: '8px' }}
            >
              Hoy
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => setFiltroFecha('')}
              title="Ver histórico / todas las fechas"
              style={{ height: '34px', padding: '0 10px', fontSize: '12px', fontWeight: 600, borderRadius: '8px' }}
            >
              Todas
            </button>

            <div style={{ display: 'flex', alignItems: 'center', position: 'relative' }}>
              <i
                className="fa-solid fa-magnifying-glass"
                style={{ position: 'absolute', left: '10px', color: '#94a3b8', fontSize: '12px', pointerEvents: 'none' }}
              ></i>
              <input
                type="text"
                className="form-input"
                placeholder="Buscar chofer, camión, ticket..."
                value={busquedaBandeja}
                onChange={(e) => setBusquedaBandeja(e.target.value)}
                style={{
                  height: '34px',
                  paddingLeft: '28px',
                  paddingRight: busquedaBandeja ? '26px' : '10px',
                  fontSize: '12.5px',
                  width: '220px',
                  borderRadius: '8px',
                  border: '1.5px solid #cbd5e1',
                  background: '#f8fafc',
                }}
              />
              {busquedaBandeja && (
                <button
                  type="button"
                  onClick={() => setBusquedaBandeja('')}
                  style={{ position: 'absolute', right: '7px', background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: '12px' }}
                  title="Limpiar búsqueda"
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              )}
            </div>
          </div>

          {/* Resumen único del día (sin repetir en Control Diario) */}
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', fontSize: '12px', fontWeight: 700 }}>
            <span style={{ background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', padding: '4px 10px', borderRadius: '8px' }}>
              Entradas: +{totalEntradasReceptoria.toLocaleString('es-VE')} L
            </span>
            <span style={{ background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', padding: '4px 10px', borderRadius: '8px' }}>
              Salidas: -{totalSalidasReceptoria.toLocaleString('es-VE')} L
            </span>
            <span style={{ background: '#f8fafc', color: diferenciaBalance < 0 ? '#dc2626' : '#0f172a', border: '1px solid #cbd5e1', padding: '4px 10px', borderRadius: '8px' }}>
              Stock Día: {diferenciaBalance > 0 ? `+${diferenciaBalance.toLocaleString('es-VE')}` : diferenciaBalance.toLocaleString('es-VE')} L
            </span>
          </div>
        </div>

        {/* 3 PESTAÑAS OPERATIVAS LIMPIAS (SIN DROPDOWN DUPLICADO) */}
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '12px' }}>
          {[
            { id: 'ENTRADAS', label: '1. Entradas a Silos', icon: 'fa-truck-ramp-box', count: conteosEntradas.total, color: '#0284c7', bg: '#e0f2fe' },
            { id: 'SALIDAS', label: '2. Salidas a Compañías', icon: 'fa-building-wheat', count: conteosSalidas.total, color: '#9333ea', bg: '#f3e8ff' },
            { id: 'HISTORIAL', label: '3. Control Diario', icon: 'fa-table-list', count: entregasHoy.length, color: '#0f766e', bg: '#ccfbf1' },
          ].map((seg) => {
            const esActivo = segmentoActivo === seg.id;
            return (
              <button
                key={seg.id}
                type="button"
                className="btn btn-sm"
                onClick={() => setSegmentoActivo(seg.id as any)}
                style={{
                  borderRadius: '20px',
                  fontWeight: 700,
                  padding: '6px 16px',
                  fontSize: '12.5px',
                  border: `1.5px solid ${esActivo ? seg.color : '#cbd5e1'}`,
                  background: esActivo ? seg.color : '#ffffff',
                  color: esActivo ? '#ffffff' : '#475569',
                  cursor: 'pointer',
                  transition: 'all 0.2s',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className={`fa-solid ${seg.icon}`} style={{ color: esActivo ? '#ffffff' : seg.color }}></i>
                {seg.label}
                <span
                  className="badge"
                  style={{
                    background: esActivo ? 'rgba(255,255,255,0.25)' : seg.bg,
                    color: esActivo ? '#ffffff' : seg.color,
                    marginLeft: '4px',
                    fontSize: '11px',
                  }}
                >
                  {seg.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* BANDEJA 1: ENTRADAS - CAMIONES EN ESPERA */}
        {segmentoActivo === 'ENTRADAS' && (
          <div
            id="cardBandejaEnEspera"
            className="content-card"
            style={{
              marginBottom: '18px',
              borderRadius: '12px',
              boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
              border: '1px solid #e2e8f0',
              borderLeft: '4px solid #0284c7',
              background: '#ffffff',
              padding: '16px 20px',
            }}
          >
            <div style={{ marginBottom: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: '#0284c7', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <i className="fa-solid fa-truck-ramp-box"></i> 1. ENTRADAS: RECEPCIÓN DE LECHE DE FINCAS (CONTROL RUTAS)
                </h3>
                <span className="badge" style={{ background: '#e0f2fe', color: '#0284c7', fontWeight: 800, border: '1px solid #bae6fd' }}>
                  {camionesEnEspera.length} {camionesEnEspera.length === 1 ? 'Camión' : 'Camiones'}
                </span>
                <span
                  className="badge"
                  style={{
                    background: conteosEntradas.porConfirmar > 0 ? '#fef3c7' : '#dcfce7',
                    color: conteosEntradas.porConfirmar > 0 ? '#b45309' : '#15803d',
                    fontWeight: 800,
                    border: `1px solid ${conteosEntradas.porConfirmar > 0 ? '#fcd34d' : '#bbf7d0'}`,
                  }}
                >
                  {conteosEntradas.porConfirmar > 0
                    ? `⏳ Faltan por confirmar: ${conteosEntradas.porConfirmar}`
                    : '✅ Todas confirmadas'}
                </span>
              </div>

              {/* Sub-filtros interactivos de Entradas */}
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {[
                  { id: 'TODAS', label: 'Todas', count: conteosEntradas.total, color: '#475569', bg: '#f1f5f9' },
                  { id: 'EN_SILOS', label: '⏳ En Silos / Por Recibir', count: conteosEntradas.enSilos, color: '#16a34a', bg: '#dcfce7' },
                  { id: 'RECEPCIONADAS', label: '✅ Recepcionadas', count: conteosEntradas.recepcionadas, color: '#0284c7', bg: '#e0f2fe' },
                ].map((sf) => {
                  const sel = subFiltroEntradas === sf.id;
                  return (
                    <button
                      key={sf.id}
                      type="button"
                      onClick={() => setSubFiltroEntradas(sf.id as any)}
                      style={{
                        border: sel ? `1.5px solid ${sf.color}` : '1px solid #cbd5e1',
                        background: sel ? sf.bg : '#ffffff',
                        color: sel ? sf.color : '#64748b',
                        fontWeight: sel ? 800 : 600,
                        fontSize: '11.5px',
                        padding: '4px 10px',
                        borderRadius: '8px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <span>{sf.label}</span>
                      <span style={{ fontSize: '10.5px', opacity: 0.85, fontWeight: 800 }}>({sf.count})</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {camionesEnEspera.length === 0 ? (
              <div style={{ padding: '24px', textAlign: 'center', color: '#94a3b8', fontSize: '13px' }}>
                <i className="fa-solid fa-circle-check" style={{ color: '#10b981', marginRight: '6px' }}></i>
                No hay camiones en este estado para la fecha seleccionada.
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: '14px' }}>
                {camionesEnEspera.map((c: any) => {
                  const enviadoARecep = viajeEstaEnviadoAReceptoria(c);
                  const procId = Number(c.procesoActualId || 1);
                  const est = String(c.estado || '').toUpperCase().trim();
                  const isConfirmadoFinalizado = procId >= 4 || est === 'FINALIZADO';
                  const isRecepcionado = isConfirmadoFinalizado || est === 'RECEPCIONADO' || Number(c.litrosRecibidosReceptoria || c.totalLitrosReceptoria || 0) > 0;
                  const isPendienteConfirmar = isRecepcionado && !isConfirmadoFinalizado;

                  // 1. Litros reales y paradas
                  const litrosRecogidos = Number(c._litrosRecogidos || 0);
                  const totalParadas = Number(c._totalParadas || 0);

                  // 2. Chofer Asignado
                  const choferNombre = resolverConductorViaje(c);

                  // 3. Camión y Capacidad
                  const camionObj = camiones.find(cam => cam.id === c.camionId || (cam.placa && c.camionPlaca && cam.placa.trim().toUpperCase() === c.camionPlaca.trim().toUpperCase()));
                  const placaCamion = c.camionPlaca || camionObj?.placa || 'Cisterna';
                  const marcaModelo = camionObj ? `${camionObj.marca || ''} ${camionObj.modelo || ''}`.trim() : '';
                  const capacidad = Number(c.capacidadCamionLitros || camionObj?.capacidadLitros || 5500);
                  const pctCapacidad = capacidad > 0 ? Math.min(100, Math.round((litrosRecogidos / capacidad) * 100)) : 0;

                  // 4. Ruta Logística (sin sustituir nunca por nombre de finca; si no seleccionó ruta, mostrar LIBRE)
                  const esEntradaTercero = String(c.observacion || '').includes('[ENTRADA TERCERO]');
                  const fincaTerceroNom = esEntradaTercero && c._fincas?.length > 0 ? (c._fincas[0].fincaNombre || c._fincas[0].nombre) : '';
                  const rutaNombre = c.rutasLogisticasNombres || c.rutaLogisticaNombre || c.rutaNombre || 'LIBRE';

                  // 5. Fechas y Horas
                  const fechaFmt = c.fecha ? new Date(c.fecha).toLocaleDateString('es-VE') : '';
                  const horaSalida = c.createdAt ? new Date(c.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
                  const horaLlegada = (c as any).fechaLlegadaReceptoria ? new Date((c as any).fechaLlegadaReceptoria).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';

                  // 6. Tipo de leche (si aplica búfala)
                  const esBufala = String((c as any).tipoLeche || '').toUpperCase().includes('BUFAL') || (c._fincas && c._fincas.some((f: any) => String(f.tipoLeche || '').toUpperCase().includes('BUFAL')));

                  return (
                    <div
                      key={c.id}
                      style={{
                        background: '#ffffff',
                        border: '1px solid #e2e8f0',
                        borderTop: isConfirmadoFinalizado ? '4px solid #10b981' : (isPendienteConfirmar ? '4px solid #f59e0b' : (enviadoARecep ? '4px solid #0284c7' : '4px solid #f59e0b')),
                        borderRadius: '12px',
                        padding: '14px 16px',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: '10px',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                      }}
                    >
                      {/* CABECERA: Camión, Placa, Estado y Ticket ID */}
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', marginBottom: '6px' }}>
                          <div>
                            <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '15px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <i className="fa-solid fa-truck" style={{ color: '#0284c7' }}></i>
                              <span>{placaCamion}</span>
                              {marcaModelo && (
                                <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 500 }}>
                                  ({marcaModelo})
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600, marginTop: '2px', display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                              <i className="fa-regular fa-calendar-days" style={{ color: '#0284c7' }}></i>
                              <span>{fechaFmt || hoyStr}</span>
                              {horaSalida && <span>• Salida: {horaSalida}</span>}
                              {horaLlegada && <span style={{ color: '#0369a1', fontWeight: 700 }}>• Llegada: {horaLlegada}</span>}
                              <span
                                style={{
                                  background: esEntradaTercero || String((c as any).tipoServicioNombre || '').toUpperCase().includes('TRANSP') ? '#f3e8ff' : '#e0f2fe',
                                  color: esEntradaTercero || String((c as any).tipoServicioNombre || '').toUpperCase().includes('TRANSP') ? '#7e22ce' : '#0369a1',
                                  padding: '1px 7px',
                                  borderRadius: '6px',
                                  fontSize: '10px',
                                  fontWeight: 800,
                                }}
                              >
                                {esEntradaTercero || String((c as any).tipoServicioNombre || '').toUpperCase().includes('TRANSP') ? 'TRANSPORTE' : 'RUTA'}
                              </span>
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: '5px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                            {hasBufala && (
                              <span
                                className="badge"
                                style={{
                                  background: esBufala ? '#f3e8ff' : '#e0f2fe',
                                  color: esBufala ? '#7e22ce' : '#0369a1',
                                  border: `1px solid ${esBufala ? '#d8b4fe' : '#bae6fd'}`,
                                  fontWeight: 800,
                                  fontSize: '10px',
                                  padding: '2px 6px',
                                  borderRadius: '6px',
                                }}
                              >
                                {esBufala ? '🐃 BÚFALA' : '🥛 VACA'}
                              </span>
                            )}
                            <span
                              className="badge"
                              style={{
                                background: isConfirmadoFinalizado ? '#dcfce7' : (isPendienteConfirmar ? '#fef3c7' : (enviadoARecep ? '#e0f2fe' : '#fef3c7')),
                                color: isConfirmadoFinalizado ? '#15803d' : (isPendienteConfirmar ? '#b45309' : (enviadoARecep ? '#0284c7' : '#b45309')),
                                fontWeight: 800,
                                fontSize: '11px',
                                border: isConfirmadoFinalizado ? '1px solid #bbf7d0' : (isPendienteConfirmar ? '1px solid #fcd34d' : (enviadoARecep ? '1px solid #bae6fd' : '1px solid #fde68a')),
                                padding: '3px 7px',
                              }}
                            >
                              <i className={`fa-solid ${isConfirmadoFinalizado ? 'fa-circle-check' : (isPendienteConfirmar ? 'fa-hourglass-half' : (enviadoARecep ? 'fa-building-wheat' : 'fa-clock'))} mr-1`}></i>
                              {isConfirmadoFinalizado ? 'Confirmado / Finalizado' : (isPendienteConfirmar ? 'Recepcionado (Por Confirmar)' : (enviadoARecep ? 'En Planta' : 'En Recolección'))}
                            </span>
                            <span className="badge" style={{ background: '#f1f5f9', color: '#334155', fontWeight: 800, border: '1px solid #cbd5e1' }}>
                              #{c.codigoTicket || c.id}
                            </span>
                          </div>
                        </div>

                        {/* CHOFER & RUTA LOGÍSTICA */}
                        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '8px 10px', margin: '8px 0', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <div style={{ fontSize: '13px', color: '#0f172a', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <i className="fa-solid fa-user-tie" style={{ color: '#0284c7' }}></i>
                            <span>{choferNombre}</span>
                          </div>
                          <div style={{ fontSize: '12px', color: '#475569', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '4px' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                              <i className={`fa-solid ${esEntradaTercero && fincaTerceroNom ? 'fa-tractor' : 'fa-route'}`} style={{ color: '#64748b' }}></i>
                              <strong style={{ color: '#334155' }}>
                                {esEntradaTercero && fincaTerceroNom ? `Tercero (Finca): ${fincaTerceroNom}` : `Ruta: ${rutaNombre}`}
                              </strong>
                            </span>
                            {totalParadas > 0 && (
                              <span style={{ fontSize: '11px', background: '#e0f2fe', color: '#0369a1', padding: '1px 6px', borderRadius: '4px', fontWeight: 700, border: '1px solid #bae6fd' }}>
                                <i className="fa-solid fa-location-dot mr-1"></i> {totalParadas} {totalParadas === 1 ? 'parada' : 'paradas registradas'}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* LITROS RECOGIDOS & CAPACIDAD DEL CAMIÓN */}
                        <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '8px', padding: '8px 10px', margin: '6px 0' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '4px' }}>
                            <span style={{ fontSize: '12px', color: '#0369a1', fontWeight: 700 }}>Litros en Camión:</span>
                            <span style={{ fontFamily: 'monospace', fontWeight: 900, color: '#0284c7', fontSize: '18px' }}>
                              {litrosRecogidos.toLocaleString()} <small style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Lts</small>
                            </span>
                          </div>

                          {(() => {
                            const paradasCard = fincasTicketsMap[c.id] || [];
                            if (paradasCard.length === 0) return null;
                            let ltsRuta = 0;
                            let cntRuta = 0;
                            let ltsTransp = 0;
                            let cntTransp = 0;
                            paradasCard.forEach((p: any) => {
                              const ltsP = Number(p.litros ?? p.Litros ?? p.litrosLeche ?? 0);
                              if (ltsP <= 0) return;
                              const cat = (fincasCatalogo || []).find((fc: any) => Number(fc.id) === Number(p.fincaId || p.FincaId || p.id));
                              const tsId = Number(p.tipoServicioId || cat?.tipoServicioId || 1);
                              if (tsId === 2) {
                                ltsTransp += ltsP;
                                cntTransp++;
                              } else {
                                ltsRuta += ltsP;
                                cntRuta++;
                              }
                            });
                            if (cntRuta === 0 && cntTransp === 0) return null;
                            return (
                              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '6px' }}>
                                {cntRuta > 0 && (
                                  <span style={{ fontSize: '10.5px', fontWeight: 800, padding: '2px 7px', borderRadius: '6px', background: '#dbeafe', color: '#1d4ed8', border: '1px solid #bfdbfe' }}>
                                    🛣️ Ruta: {ltsRuta.toLocaleString()} L ({cntRuta})
                                  </span>
                                )}
                                {cntTransp > 0 && (
                                  <span style={{ fontSize: '10.5px', fontWeight: 800, padding: '2px 7px', borderRadius: '6px', background: '#f3e8ff', color: '#7e22ce', border: '1px solid #d8b4fe' }}>
                                    🚛 Transporte: {ltsTransp.toLocaleString()} L ({cntTransp})
                                  </span>
                                )}
                              </div>
                            );
                          })()}

                          {capacidad > 0 && (
                            <div>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: '#64748b', marginBottom: '3px', fontWeight: 600 }}>
                                <span>Capacidad: {capacidad.toLocaleString()} L</span>
                                <span style={{ color: pctCapacidad > 90 ? '#b91c1c' : '#0284c7', fontWeight: 800 }}>{pctCapacidad}% ocupación</span>
                              </div>
                              <div style={{ width: '100%', height: '6px', background: '#e2e8f0', borderRadius: '4px', overflow: 'hidden' }}>
                                <div
                                  style={{
                                    width: `${pctCapacidad}%`,
                                    height: '100%',
                                    background: pctCapacidad > 95 ? '#ef4444' : (pctCapacidad > 80 ? '#3b82f6' : '#0284c7'),
                                    borderRadius: '4px',
                                    transition: 'width 0.3s ease',
                                  }}
                                ></div>
                              </div>
                            </div>
                          )}

                          {c.observacion && (
                            <div style={{ marginTop: '5px', fontSize: '11px', color: '#475569', fontStyle: 'italic', display: 'flex', alignItems: 'center', gap: '4px' }}>
                              <i className="fa-regular fa-comment-dots text-sky-600"></i>
                              <span>{c.observacion}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* ACCIONES Y BOTONES */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px', paddingTop: '8px', borderTop: '1px solid #e2e8f0' }}>
                        {isRecepcionado ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <div
                              style={{
                                background: isConfirmadoFinalizado ? '#f0fdf4' : '#fffbeb',
                                border: isConfirmadoFinalizado ? '1px solid #bbf7d0' : '1px solid #fde68a',
                                color: isConfirmadoFinalizado ? '#15803d' : '#b45309',
                                borderRadius: '6px',
                                padding: '6px 10px',
                                fontSize: '11.5px',
                                fontWeight: 800,
                                textAlign: 'center',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '6px',
                              }}
                            >
                              <i className={`fa-solid ${isConfirmadoFinalizado ? 'fa-circle-check' : 'fa-hourglass-half'}`}></i>
                              {isConfirmadoFinalizado
                                ? `Confirmado en Silos (${Number(c.litrosRecibidosReceptoria || c.totalLitrosReceptoria || litrosRecogidos).toLocaleString()} Lts)`
                                : `Descargado en Silos (${Number(c.litrosRecibidosReceptoria || litrosRecogidos).toLocaleString()} Lts) — Falta Confirmar`}
                            </div>
                            {(() => {
                              const ltsReales = Number(c.litrosRecibidosReceptoria || c.totalLitrosReceptoria || 0);
                              const diff = ltsReales > 0 && litrosRecogidos > 0 ? ltsReales - litrosRecogidos : 0;
                              const pctDiff = litrosRecogidos > 0 ? ((Math.abs(diff) / litrosRecogidos) * 100).toFixed(2) : '0.00';
                              if (!isConfirmadoFinalizado && ltsReales <= 0) return null;
                              return (
                                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                  {diff !== 0 && (
                                    <span
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px',
                                        padding: '3px 9px',
                                        borderRadius: '6px',
                                        fontSize: '11px',
                                        fontWeight: 800,
                                        background: diff < 0 ? '#fef2f2' : '#eff6ff',
                                        color: diff < 0 ? '#dc2626' : '#1d4ed8',
                                        border: `1px solid ${diff < 0 ? '#fecaca' : '#bfdbfe'}`,
                                      }}
                                    >
                                      <i className={`fa-solid ${diff < 0 ? 'fa-triangle-exclamation' : 'fa-circle-plus'}`}></i>
                                      {diff < 0
                                        ? `Merma: ${diff.toLocaleString()} Lts (-${pctDiff}%)`
                                        : `Sobrante: +${diff.toLocaleString()} Lts (+${pctDiff}%)`}
                                    </span>
                                  )}
                                  {isConfirmadoFinalizado && (
                                    <SemaforoToleranciaBadge
                                      litrosEsperados={litrosRecogidos}
                                      litrosReales={ltsReales}
                                      compact
                                    />
                                  )}
                                </div>
                              );
                            })()}
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => abrirModalValidarFincas(c)}
                              style={{
                                fontSize: '11px',
                                fontWeight: 700,
                                padding: '5px 8px',
                                background: isPendienteConfirmar ? '#fef3c7' : '#ffffff',
                                border: isPendienteConfirmar ? '1px solid #f59e0b' : '1px solid #cbd5e1',
                                color: isPendienteConfirmar ? '#92400e' : '#475569',
                                borderRadius: '6px',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '5px',
                              }}
                            >
                              <i className={`fa-solid ${isPendienteConfirmar ? 'fa-check-double text-amber-600' : 'fa-clipboard-list text-sky-600'}`}></i>
                              {isPendienteConfirmar ? `Verificar y Confirmar (${totalParadas})` : `Ver Auditoría de Fincas (${totalParadas})`}
                            </button>
                          </div>
                        ) : enviadoARecep ? (
                          <>
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: String(c.observacion || '').includes('[ENTRADA TERCERO]') ? '1fr' : '1fr 1fr',
                                gap: '6px',
                              }}
                            >
                              {canEditEntregas && !String(c.observacion || '').includes('[ENTRADA TERCERO]') && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => abrirModalValidarFincas(c)}
                                  style={{
                                    fontSize: '11px',
                                    fontWeight: 800,
                                    padding: '6px 8px',
                                    background: ticketsFincasValidadas.has(c.id) ? '#dcfce7' : '#f0fdf4',
                                    color: ticketsFincasValidadas.has(c.id) ? '#15803d' : '#16a34a',
                                    border: `1.5px solid ${ticketsFincasValidadas.has(c.id) ? '#86efac' : '#bbf7d0'}`,
                                    borderRadius: '6px',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '4px',
                                    cursor: 'pointer',
                                  }}
                                  title="Modal para validar que los litros y recibos de cada finca con litros estén correctos"
                                >
                                  <i className={ticketsFincasValidadas.has(c.id) ? "fa-solid fa-circle-check text-green-600" : "fa-solid fa-clipboard-check text-emerald-600"}></i>
                                  {ticketsFincasValidadas.has(c.id) ? 'Fincas Auditadas' : 'Validar Fincas'}
                                </button>
                              )}

                              {(canCreateEntregas || canEditEntregas) && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  onClick={() => abrirModalVerificarViaje(c)}
                                  style={{
                                    fontSize: '11px',
                                    fontWeight: 800,
                                    padding: '6px 8px',
                                    background: 'linear-gradient(135deg, #0284c7, #0369a1)',
                                    border: 'none',
                                    color: '#ffffff',
                                    borderRadius: '6px',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '5px',
                                    boxShadow: '0 2px 6px rgba(2, 132, 199, 0.25)',
                                    cursor: 'pointer',
                                  }}
                                  title="Verificar litros y Descargar en Silos o Recargar y Despachar a Compañía"
                                >
                                  <i className="fa-solid fa-arrow-down-to-bracket"></i>
                                  {ticketsFincasValidadas.has(c.id) ? 'Recibir Carga' : 'Confirmar en Silos'}
                                </button>
                              )}
                            </div>

                            {canEditEntregas && String(c.observacion || '').includes('[ENTRADA TERCERO]') && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={async () => {
                                  const fincasT = fincasTicketsMap[c.id] || (await operacionesApi.getFincasViaje(c.id).catch(() => []));
                                  const primeraFinca = Array.isArray(fincasT) && fincasT.length > 0 ? fincasT[0] : null;
                                  setEditandoEntradaTerceroId(c.id);
                                  setFormEntradaTercero({
                                    fecha: c.fecha ? String(c.fecha).split('T')[0] : filtroFecha || hoyStr,
                                    fincaId: Number((primeraFinca as any)?.fincaId || 0),
                                    crearFincaNueva: false,
                                    nuevaFincaNombre: '',
                                    nuevaFincaPropietario: '',
                                    nuevaFincaPrecioLitro: '',
                                    tipoLeche: String((primeraFinca as any)?.tipoLeche || 'VACA').toUpperCase(),
                                    litros: String(litrosRecogidos || c.totalLitrosFinca || ''),
                                    observacion: String(c.observacion || '').replace('[ENTRADA TERCERO]', '').trim(),
                                  });
                                  setModalEntradaTercero(true);
                                }}
                                style={{
                                  width: '100%',
                                  fontWeight: 800,
                                  fontSize: '11.5px',
                                  background: '#fef3c7',
                                  color: '#b45309',
                                  border: '1px solid #f59e0b',
                                  padding: '6px 8px',
                                  borderRadius: '6px',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: '5px',
                                }}
                              >
                                <i className="fa-solid fa-pen"></i> Editar Entrada (Tercero)
                              </button>
                            )}

                            {canEditEntregas && !String(c.observacion || '').includes('[ENTRADA TERCERO]') && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => handleDevolverTicketAlChofer(c.id)}
                                style={{
                                  width: '100%',
                                  fontWeight: 700,
                                  fontSize: '11px',
                                  background: '#fff1f2',
                                  color: '#be123c',
                                  border: '1px solid #fecdd3',
                                  padding: '5px 8px',
                                  borderRadius: '6px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: '5px',
                                  cursor: 'pointer',
                                }}
                                title="Devolver ticket al chofer para que pueda agregar o modificar fincas"
                              >
                                <i className="fa-solid fa-arrow-rotate-left"></i> Devolver Ticket al Chofer
                              </button>
                            )}
                          </>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <div
                              style={{
                                width: '100%',
                                fontSize: '11px',
                                fontWeight: 800,
                                padding: '7px 10px',
                                background: '#fffbeb',
                                border: '1.5px solid #fde68a',
                                color: '#b45309',
                                borderRadius: '6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '6px',
                              }}
                            >
                              <i className="fa-solid fa-clock"></i> Chofer en Recolección (Pendiente Envío)
                            </div>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => handleForzarEnvioReceptoria(c)}
                              style={{
                                width: '100%',
                                fontSize: '11px',
                                fontWeight: 700,
                                padding: '5px 8px',
                                background: '#eff6ff',
                                border: '1px solid #bfdbfe',
                                color: '#1d4ed8',
                                borderRadius: '6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '5px',
                                cursor: 'pointer',
                              }}
                              title="Marcar llegada a planta si el chofer tuvo problemas de señal en campo"
                            >
                              <i className="fa-solid fa-bolt text-blue-600"></i> Recibir en Planta (Soporte Admin)
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* BANDEJA 2: SALIDAS - DESPACHOS A COMPAÑÍAS Y QUESERAS */}
        {segmentoActivo === 'SALIDAS' && (
          <div
            id="cardBandejaEnTransito"
            className="content-card"
            style={{
              marginBottom: '18px',
              borderRadius: '12px',
              boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
              border: '1px solid #e2e8f0',
              borderLeft: '4px solid #9333ea',
              background: '#ffffff',
              padding: '16px 20px',
            }}
          >
            <div style={{ marginBottom: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: '#9333ea', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <i className="fa-solid fa-building-wheat"></i> 2. SALIDAS: DESPACHOS A COMPAÑÍAS (CONTROL COMPAÑÍAS)
                </h3>
                <span className="badge" style={{ background: '#f3e8ff', color: '#9333ea', fontWeight: 800, border: '1px solid #e9d5ff' }}>
                  {salidasTransito.length + salidasFinalizadas.length} {salidasTransito.length + salidasFinalizadas.length === 1 ? 'Salida' : 'Salidas'}
                </span>
                <span
                  className="badge"
                  style={{
                    background: conteosSalidas.enTransito > 0 ? '#fef3c7' : '#dcfce7',
                    color: conteosSalidas.enTransito > 0 ? '#b45309' : '#15803d',
                    fontWeight: 800,
                    border: `1px solid ${conteosSalidas.enTransito > 0 ? '#fcd34d' : '#bbf7d0'}`,
                  }}
                >
                  {conteosSalidas.enTransito > 0
                    ? `⏳ Faltan por confirmar: ${conteosSalidas.enTransito}`
                    : '✅ Todas confirmadas'}
                </span>
              </div>

              {/* Sub-filtros interactivos de Salidas */}
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {[
                  { id: 'TODAS', label: 'Todas', count: conteosSalidas.total, color: '#475569', bg: '#f1f5f9' },
                  { id: 'EN_TRANSITO', label: '🚚 En Tránsito', count: conteosSalidas.enTransito, color: '#9333ea', bg: '#f3e8ff' },
                  { id: 'FINALIZADAS', label: '🏢 Entregadas', count: conteosSalidas.finalizadas, color: '#059669', bg: '#d1fae5' },
                ].map((sf) => {
                  const sel = subFiltroSalidas === sf.id;
                  return (
                    <button
                      key={sf.id}
                      type="button"
                      onClick={() => setSubFiltroSalidas(sf.id as any)}
                      style={{
                        border: sel ? `1.5px solid ${sf.color}` : '1px solid #cbd5e1',
                        background: sel ? sf.bg : '#ffffff',
                        color: sel ? sf.color : '#64748b',
                        fontWeight: sel ? 800 : 600,
                        fontSize: '11.5px',
                        padding: '4px 10px',
                        borderRadius: '8px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <span>{sf.label}</span>
                      <span style={{ fontSize: '10.5px', opacity: 0.85, fontWeight: 800 }}>({sf.count})</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {salidasTransito.length === 0 ? (
              <div style={{ padding: '20px', textAlign: 'center', color: '#94a3b8', fontSize: '13px' }}>
                <i className="fa-solid fa-circle-check" style={{ color: '#10b981', marginRight: '6px' }}></i>
                No hay viajes a compañías en tránsito para la fecha seleccionada.
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(335px, 1fr))', gap: '14px' }}>
                {salidasTransito.map((d) => {
                  const compObj = companias.find((c) => c.id === d.companiaId);
                  const camionObj = camiones.find((c) => c.id === d.camionId);
                  const nombreComp = d.nombreCompania || d.companiaNombre || compObj?.nombre || `Planta #${d.companiaId}`;
                  const placaCamion = d.camionPlaca || camionObj?.placa || 'Cisterna Planta';
                  const conductorNom =
                    d.nombreConductor ||
                    (d as any).conductorNombre ||
                    (d as any).choferNombre ||
                    usuarios.find((u) => u.id === ((d as any).usuarioId || (d as any).conductorId))?.nombreCompleto ||
                    'Chofer Asignado';
                  const despachados = Number(d.litrosDespachados || 0);
                  const origenInfo = getOrigenDespacho(d);
                  const esBufalaDesp = (d.tipoLeche || '').toUpperCase().includes('BUFAL');
                  const fechaFmt = d.fecha ? new Date(d.fecha).toLocaleDateString('es-VE') : hoyStr;

                  return (
                    <article
                      key={d.id}
                      style={{
                        background: '#ffffff',
                        border: '1px solid #e2e8f0',
                        borderTop: '3px solid #9333ea',
                        borderRadius: '14px',
                        padding: '14px 15px',
                        boxShadow: '0 2px 10px rgba(15, 23, 42, 0.05)',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: '10px',
                        overflow: 'hidden',
                        minWidth: 0,
                      }}
                    >
                      {/* Header semántico: Fila 1 (ID + Estado sin desbordar), Fila 2 (Metadatos en chips) */}
                      <header style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                          <strong
                            style={{
                              color: '#6b21a8',
                              fontSize: '14.5px',
                              fontWeight: 800,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              whiteSpace: 'nowrap',
                              flexShrink: 0,
                            }}
                          >
                            <i className="fa-solid fa-file-invoice" style={{ color: '#9333ea' }}></i>
                            Salida #{d.id}
                          </strong>
                          <span
                            style={{
                              background: '#fef3c7',
                              color: '#b45309',
                              fontWeight: 800,
                              fontSize: '10.5px',
                              border: '1px solid #fcd34d',
                              letterSpacing: '0.03em',
                              padding: '3px 8px',
                              borderRadius: '999px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              whiteSpace: 'nowrap',
                              flexShrink: 0,
                            }}
                          >
                            <i className="fa-solid fa-clock-rotate-left"></i> ESPERANDO CHOFER
                          </span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '5px' }}>
                          {hasBufala && (
                            <span
                              style={{
                                background: esBufalaDesp ? '#f3e8ff' : '#e0f2fe',
                                color: esBufalaDesp ? '#7e22ce' : '#0369a1',
                                border: `1px solid ${esBufalaDesp ? '#d8b4fe' : '#bae6fd'}`,
                                fontWeight: 800,
                                fontSize: '10px',
                                padding: '2px 7px',
                                borderRadius: '6px',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {esBufalaDesp ? '🐃 BÚFALA' : '🥛 VACA'}
                            </span>
                          )}
                          <span
                            style={{
                              background: origenInfo.bg,
                              color: origenInfo.color,
                              border: `1px solid ${origenInfo.border}`,
                              fontWeight: 800,
                              fontSize: '10px',
                              padding: '2px 7px',
                              borderRadius: '6px',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {origenInfo.label}
                          </span>
                          <span
                            style={{
                              background: '#f8fafc',
                              color: '#475569',
                              border: '1px solid #e2e8f0',
                              fontWeight: 700,
                              fontSize: '10px',
                              padding: '2px 7px',
                              borderRadius: '6px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <i className="fa-regular fa-calendar-days" style={{ color: '#9333ea' }}></i>
                            {fechaFmt}
                          </span>
                          {esReceptoriaPrincipal(nombreComp) && (
                            <span
                              style={{
                                background: '#dcfce7',
                                color: '#166534',
                                border: '1px solid #86efac',
                                fontWeight: 800,
                                fontSize: '10px',
                                padding: '2px 7px',
                                borderRadius: '6px',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              🏢 PLANTA PRINCIPAL
                            </span>
                          )}
                        </div>
                      </header>

                      {/* Contenido principal: Destino + Chofer a la izquierda, KPI Litros a la derecha */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '10px',
                            background: 'linear-gradient(135deg, #faf5ff, #f8fafc)',
                            border: '1px solid #e9d5ff',
                            borderRadius: '10px',
                            padding: '10px 12px',
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: '10px', fontWeight: 700, color: '#7e22ce', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                              Destino
                            </div>
                            <div
                              style={{
                                fontSize: '14.5px',
                                fontWeight: 800,
                                color: '#0f172a',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={nombreComp}
                            >
                              {nombreComp}
                            </div>
                            <div
                              style={{
                                fontSize: '11.5px',
                                color: '#475569',
                                fontWeight: 600,
                                marginTop: '3px',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '5px',
                                flexWrap: 'wrap',
                              }}
                            >
                              <i className="fa-solid fa-user-tie" style={{ color: '#9333ea', fontSize: '11px' }}></i>
                              <span style={{ color: '#1e293b', fontWeight: 700 }}>{conductorNom}</span>
                              <span style={{ color: '#94a3b8' }}>•</span>
                              <span>{placaCamion}</span>
                            </div>
                            {d.numeroGuiaSADA && (
                              <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                                <i className="fa-solid fa-file-shield" style={{ color: '#9333ea', marginRight: '4px' }}></i>
                                Guía: <strong style={{ color: '#1e293b' }}>{d.numeroGuiaSADA}</strong>
                              </div>
                            )}
                          </div>

                          <div
                            style={{
                              textAlign: 'right',
                              background: '#ffffff',
                              border: '1px solid #e9d5ff',
                              borderRadius: '8px',
                              padding: '6px 10px',
                              flexShrink: 0,
                            }}
                          >
                            <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#7e22ce', textTransform: 'uppercase' }}>
                              Salida
                            </div>
                            <strong style={{ fontFamily: 'monospace', fontSize: '16px', color: '#7e22ce', fontWeight: 900, whiteSpace: 'nowrap' }}>
                              {despachados.toLocaleString()} L
                            </strong>
                          </div>
                        </div>

                        <div
                          style={{
                            fontSize: '11px',
                            color: '#1d4ed8',
                            background: '#eff6ff',
                            border: '1px solid #dbeafe',
                            borderRadius: '8px',
                            padding: '5px 9px',
                            fontWeight: 600,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <i className="fa-solid fa-mobile-screen-button" style={{ flexShrink: 0 }}></i>
                          <span>El chofer confirma litros y recibo desde la App Móvil.</span>
                        </div>
                      </div>

                      {/* Footer semántico: Acciones compactas en fila sin apilar 4 botones gigantes */}
                      <footer style={{ display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '2px' }}>
                        {d.controlRutaId && (fincasCatalogo || []).some((fc: any) => Number(fc.companiaId) === Number(d.companiaId)) && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => abrirModalValidarFincasDesdeDespacho(d)}
                            style={{
                              width: '100%',
                              fontWeight: 700,
                              fontSize: '11.5px',
                              background: ticketsFincasValidadas.has(Number(d.controlRutaId)) ? '#dcfce7' : '#ecfdf5',
                              border: `1px solid ${ticketsFincasValidadas.has(Number(d.controlRutaId)) ? '#86efac' : '#a7f3d0'}`,
                              color: ticketsFincasValidadas.has(Number(d.controlRutaId)) ? '#15803d' : '#047857',
                              padding: '6px 10px',
                              borderRadius: '8px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '6px',
                              cursor: 'pointer',
                            }}
                            title="Auditar y validar litros y recibos de cada finca antes de confirmar"
                          >
                            <i className={`fa-solid ${ticketsFincasValidadas.has(Number(d.controlRutaId)) ? 'fa-circle-check text-green-600' : 'fa-clipboard-check text-emerald-600'}`}></i>
                            {ticketsFincasValidadas.has(Number(d.controlRutaId)) ? 'Fincas & Recibos Auditados' : 'Auditar Fincas & Recibos'}
                          </button>
                        )}

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          {(canCreateEntregas || canEditEntregas) && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setDespachoSeleccionado(d);
                                setLitrosConfirmadosInput(Number(d.litrosDespachados || (d as any).LitrosDespachados || 0));
                                setObsConfirmacionInput('');
                                if (
                                  d.controlRutaId &&
                                  !ticketsFincasValidadas.has(Number(d.controlRutaId)) &&
                                  (fincasCatalogo || []).some((fc: any) => Number(fc.companiaId) === Number(d.companiaId))
                                ) {
                                  abrirModalValidarFincasDesdeDespacho(d);
                                } else {
                                  setModalConfirmar(true);
                                }
                              }}
                              style={{
                                flex: 1,
                                minWidth: '125px',
                                fontWeight: 700,
                                fontSize: '11.5px',
                                background: '#ecfdf5',
                                border: '1px solid #a7f3d0',
                                color: '#047857',
                                padding: '7px 10px',
                                borderRadius: '8px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '5px',
                                cursor: 'pointer',
                                whiteSpace: 'nowrap',
                              }}
                              title="Validar manualmente en caso de contingencia (Soporte Admin)"
                            >
                              <i className="fa-solid fa-clipboard-check"></i> Validar Manual
                            </button>
                          )}

                          {canEditEntregas && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setDespachoAEditar({
                                  id: d.id,
                                  fecha: d.fecha ? String(d.fecha).split('T')[0] : hoyStr,
                                  litrosDespachados: despachados,
                                  tipoLeche: d.tipoLeche || 'VACA',
                                  observacion: d.observacion || '',
                                  cicloId: Number(d.cicloId || 0) || undefined,
                                });
                                setModalEditarDespacho(true);
                              }}
                              style={{
                                fontWeight: 700,
                                fontSize: '11.5px',
                                background: '#eff6ff',
                                border: '1px solid #bfdbfe',
                                color: '#1d4ed8',
                                padding: '7px 11px',
                                borderRadius: '8px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '5px',
                                cursor: 'pointer',
                                whiteSpace: 'nowrap',
                              }}
                              title="Editar fecha, litros o detalles antes de que el chofer confirme"
                            >
                              <i className="fa-solid fa-pen-to-square"></i> Editar
                            </button>
                          )}

                          {canDeleteEntregas && d.controlRutaId && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => handleDevolverTicketAlChofer(Number(d.controlRutaId))}
                              style={{
                                fontWeight: 700,
                                fontSize: '11.5px',
                                background: '#fff1f2',
                                color: '#be123c',
                                border: '1px solid #fecdd3',
                                padding: '7px 9px',
                                borderRadius: '8px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '4px',
                                cursor: 'pointer',
                                whiteSpace: 'nowrap',
                              }}
                              title="Devolver ticket al chofer para que pueda agregar o modificar fincas"
                              aria-label="Devolver ticket al chofer"
                            >
                              <i className="fa-solid fa-arrow-rotate-left"></i> Devolver
                            </button>
                          )}

                          {canDeleteEntregas && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={eliminarDespachoMutation.isPending}
                              onClick={() => handleEliminarDespacho(d)}
                              style={{
                                fontWeight: 700,
                                fontSize: '12px',
                                background: '#fef2f2',
                                color: '#b91c1c',
                                border: '1px solid #fca5a5',
                                padding: '7px 10px',
                                borderRadius: '8px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                                flexShrink: 0,
                              }}
                              title="Eliminar definitivamente este ticket de despacho y su entrega asociada"
                              aria-label="Eliminar despacho"
                            >
                              <i className="fa-solid fa-trash-can"></i>
                            </button>
                          )}
                        </div>
                      </footer>
                    </article>
                  );
                })}
              </div>
            )}

            {/* SECCIÓN 2.1: SALIDAS FINALIZADAS / CON RECIBO SUBIDO POR EL CHOFER */}
            {salidasFinalizadas.length > 0 && (
              <div style={{ marginTop: '24px', paddingTop: '16px', borderTop: '1.5px dashed #e2e8f0' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <h4 style={{ fontSize: '14px', fontWeight: 800, color: '#166534', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <i className="fa-solid fa-circle-check text-emerald-600"></i> Salidas Finalizadas y Conciliadas en Planta ({salidasFinalizadas.length})
                  </h4>
                  <span className="badge" style={{ background: '#dcfce7', color: '#15803d', fontWeight: 800, border: '1px solid #bbf7d0' }}>
                    Confirmadas por Chofer / Báscula
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '12px' }}>
                  {salidasFinalizadas.map((f) => {
                    const desp = Number(f.litrosDespachados || 0);
                    const rec = Number(f.litrosRecibidosCompania || f.litrosConfirmados || 0);
                    const dif = rec - desp;
                    const compObj = companias.find((c) => c.id === f.companiaId);
                    const camionObj = camiones.find((c) => c.id === f.camionId);

                    return (
                      <div
                        key={`finalizada-${f.id}`}
                        style={{
                          background: '#ffffff',
                          border: '1px solid #bbf7d0',
                          borderLeft: '4px solid #10b981',
                          borderRadius: '10px',
                          padding: '12px 14px',
                          boxShadow: '0 1px 4px rgba(0,0,0,0.03)',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', marginBottom: '6px', flexWrap: 'wrap' }}>
                          <strong style={{ color: '#0f172a', fontSize: '13.5px' }}>
                            Ticket #{f.id} • {f.nombreCompania || f.companiaNombre || compObj?.nombre || 'Planta'}
                          </strong>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                            <SemaforoToleranciaBadge litrosEsperados={desp} litrosReales={rec} compact />
                            {(hasBufala || f.tipoLeche || (f.observacion || '').toUpperCase().includes('[BUFAL') || (f.observacion || '').toUpperCase().includes('[VACA]')) && (
                              <span
                                className="badge"
                                style={{
                                  background: ((f.tipoLeche || f.observacion || '').toUpperCase().includes('BUFAL')) ? '#f3e8ff' : '#e0f2fe',
                                  color: ((f.tipoLeche || f.observacion || '').toUpperCase().includes('BUFAL')) ? '#7e22ce' : '#0369a1',
                                  border: `1px solid ${((f.tipoLeche || f.observacion || '').toUpperCase().includes('BUFAL')) ? '#d8b4fe' : '#bae6fd'}`,
                                  fontWeight: 800,
                                  fontSize: '10px',
                                  padding: '2px 7px',
                                  borderRadius: '6px',
                                }}
                              >
                                {((f.tipoLeche || f.observacion || '').toUpperCase().includes('BUFAL')) ? '🐃 BÚFALA' : '🥛 VACA'}
                              </span>
                            )}
                            <span
                              className="badge"
                              style={{
                                background: getOrigenDespacho(f).bg,
                                color: getOrigenDespacho(f).color,
                                border: `1px solid ${getOrigenDespacho(f).border}`,
                                fontWeight: 800,
                                fontSize: '10px',
                                padding: '2px 7px',
                                borderRadius: '6px',
                              }}
                            >
                              {getOrigenDespacho(f).label}
                            </span>
                            <span className="badge" style={{ background: '#ecfdf5', color: '#047857', fontWeight: 800, fontSize: '10.5px' }}>
                              FINALIZADO
                            </span>
                          </div>
                        </div>

                        <div style={{ fontSize: '12px', color: '#475569', marginBottom: '8px' }}>
                          <i className="fa-solid fa-user-tie mr-1 text-slate-500"></i>
                          <strong>{f.nombreConductor || 'Chofer'}</strong> • {f.camionPlaca || camionObj?.placa || 'Cisterna'}
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px', background: '#f8fafc', padding: '8px', borderRadius: '8px', marginBottom: '8px' }}>
                          <div>
                            <span style={{ fontSize: '10px', color: '#64748b', display: 'block' }}>Despacho:</span>
                            <strong style={{ fontSize: '13px', color: '#0369a1' }}>{desp.toLocaleString()} L</strong>
                          </div>
                          <div>
                            <span style={{ fontSize: '10px', color: '#64748b', display: 'block' }}>Recibido:</span>
                            <strong style={{ fontSize: '13px', color: '#15803d' }}>{rec.toLocaleString()} L</strong>
                          </div>
                          <div>
                            <span style={{ fontSize: '10px', color: '#64748b', display: 'block' }}>Merma:</span>
                            <strong style={{ fontSize: '13px', color: dif < 0 ? '#dc2626' : '#15803d' }}>
                              {dif !== 0 ? (dif > 0 ? `+${dif.toLocaleString()} L` : `${dif.toLocaleString()} L`) : '0 L'}
                            </strong>
                          </div>
                        </div>

                        {f.fotoReciboUrl ? (
                          <button
                            type="button"
                            onClick={() => setModalVerFotoRecibo(f.fotoReciboUrl!)}
                            style={{
                              width: '100%',
                              background: '#f0fdf4',
                              border: '1.5px solid #86efac',
                              color: '#15803d',
                              borderRadius: '8px',
                              padding: '7px 10px',
                              fontSize: '12px',
                              fontWeight: 800,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '6px',
                              cursor: 'pointer',
                            }}
                          >
                            <i className="fa-solid fa-camera"></i> Ver Foto del Recibo de Báscula
                          </button>
                        ) : (
                          <div style={{ fontSize: '11px', color: '#94a3b8', fontStyle: 'italic', textAlign: 'center', padding: '4px' }}>
                            Sin comprobante fotográfico adjunto
                          </div>
                        )}

                        {canDeleteEntregas && (
                          <button
                            type="button"
                            disabled={eliminarDespachoMutation.isPending}
                            onClick={() => handleEliminarDespacho(f)}
                            style={{
                              width: '100%',
                              marginTop: '8px',
                              background: '#fef2f2',
                              border: '1px solid #fca5a5',
                              color: '#b91c1c',
                              borderRadius: '8px',
                              padding: '6px 10px',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '6px',
                              cursor: 'pointer',
                            }}
                            title="Eliminar este despacho finalizado de Receptoría y Abonos Compañías"
                          >
                            <i className="fa-solid fa-trash-can"></i> Eliminar Despacho
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* FORMULARIO DE CAPTURA RÁPIDA DE ENTREGAS */}
      {mostrarFormulario && (
        <div
          className="content-card"
          id="cardRegistroEntregaReceptoria"
          style={{
            marginBottom: '20px',
            borderRadius: '12px',
            border: '1px solid #e2e8f0',
            borderLeft: '4px solid #3b82f6',
            boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
            background: '#ffffff',
            padding: '18px 20px',
          }}
        >
          <div style={{ marginBottom: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <h3 style={{ fontSize: '15px', fontWeight: 800, color: '#1d4ed8', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <i className="fa-solid fa-truck-ramp-box"></i> Registrar Entrega en Planta / Compañía
            </h3>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => setMostrarFormulario(false)}
              style={{ height: '28px', padding: '0 8px', fontSize: '11px', borderRadius: '6px' }}
            >
              <i className="fa-solid fa-xmark"></i> Cerrar
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (formEntrega.litros === 0) {
                toast.error('Ingrese los litros entregados');
                return;
              }
              guardarEntregaMutation.mutate(formEntrega);
            }}
          >
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px', marginBottom: '14px' }}>
              {/* Fecha */}
              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px', display: 'block' }}>
                  Fecha *
                </label>
                <input
                  type="date"
                  className="form-input"
                  required
                  value={formEntrega.fecha}
                  onChange={(e) => setFormEntrega({ ...formEntrega, fecha: e.target.value })}
                  style={{ height: '38px', borderRadius: '8px' }}
                />
              </div>

              {/* Conductor */}
              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px', display: 'block' }}>
                  Conductor / Operador *
                </label>
                <ChoferSelect
                  value={formEntrega.usuarioId || undefined}
                  onChange={(val) => setFormEntrega({ ...formEntrega, usuarioId: val || 0 })}
                  placeholder="-- Seleccionar Chofer --"
                />
              </div>

              {/* Compañía / Planta */}
              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px', display: 'block' }}>
                  Compañía / Planta *
                </label>
                <CompaniaSelect
                  value={formEntrega.companiaId || undefined}
                  onChange={(val) => setFormEntrega({ ...formEntrega, companiaId: val || 0 })}
                  placeholder="-- Seleccionar Compañía / Silo --"
                />
              </div>

              {/* Litros Entregados */}
              <div>
                <label style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px', display: 'block' }}>
                  Litros Entregados *
                </label>
                <input
                  type="number"
                  className="form-input"
                  required
                  placeholder="Litros"
                  value={formEntrega.litros || ''}
                  onChange={(e) => setFormEntrega({ ...formEntrega, litros: Number(e.target.value) })}
                  style={{
                    height: '38px',
                    fontWeight: 800,
                    fontSize: '15px',
                    color: '#0369a1',
                    background: '#f0f9ff',
                    border: '1.5px solid #7dd3fc',
                    borderRadius: '8px',
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: '250px' }}>
                <label style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px', display: 'block' }}>
                  Observación / Ticket de Pesaje
                </label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ej: Ticket #8492, Guía de recepción..."
                  value={formEntrega.observacion}
                  onChange={(e) => setFormEntrega({ ...formEntrega, observacion: e.target.value })}
                  style={{ height: '38px', borderRadius: '8px' }}
                />
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={guardarEntregaMutation.isPending}
                style={{
                  height: '38px',
                  padding: '0 24px',
                  fontWeight: 700,
                  borderRadius: '8px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                  cursor: 'pointer',
                }}
              >
                <i className="fa-solid fa-floppy-disk"></i>
                {guardarEntregaMutation.isPending ? 'Guardando...' : 'Guardar Entrega'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CARD 2: TABLA Y BUSCADOR DE ENTREGAS (3 FILTROS + MODERN TABLE) */}
      <div
        className="content-card"
        id="cardHistorialEntregas"
        style={{
          padding: 0,
          overflow: 'hidden',
          borderRadius: '12px',
          boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
          border: '1px solid #e2e8f0',
          background: '#ffffff',
          marginBottom: '24px',
        }}
      >
        {/* Cabecera Estilo Cyan Original */}
        <div
          className="card-header-styled card-header-cyan"
          style={{
            background: 'linear-gradient(135deg, #0284c7, #0369a1)',
            padding: '14px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
            color: '#ffffff',
          }}
        >
          <span style={{ fontWeight: 800, fontSize: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <i className="fa-solid fa-magnifying-glass"></i> BÚSQUEDA Y CONTROL DE ENTREGAS EN RECEPTORÍA
          </span>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: '4px', background: 'rgba(15,23,42,0.35)', padding: '3px', borderRadius: '8px' }}>
              {[
                { id: 'TODOS', label: 'Todas' },
                { id: 'ENTRADAS', label: 'Entradas (+)' },
                { id: 'SALIDAS', label: 'Salidas (-)' },
              ].map((fm) => (
                <button
                  key={fm.id}
                  type="button"
                  onClick={() => { setFiltroMovimientoTabla(fm.id as any); setCurrentPage(1); }}
                  style={{
                    border: 'none',
                    borderRadius: '6px',
                    padding: '4px 10px',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    background: filtroMovimientoTabla === fm.id ? '#ffffff' : 'transparent',
                    color: filtroMovimientoTabla === fm.id ? '#0369a1' : '#e2e8f0',
                  }}
                >
                  {fm.label}
                </button>
              ))}
            </div>
            {totalFiltradoLts !== totalLitrosReceptoria && (
              <span
                style={{
                  background: 'rgba(15, 23, 42, 0.55)',
                  border: '1px solid rgba(56, 189, 248, 0.5)',
                  padding: '5px 12px',
                  borderRadius: '8px',
                  fontWeight: 600,
                  color: '#ffffff',
                }}
              >
                Total Filtrado: <strong style={{ color: '#fde047', fontWeight: 800, fontSize: '15px' }}>{totalFiltradoLts.toLocaleString('es-VE')}</strong> Lts
              </span>
            )}
          </div>
        </div>

        {/* 2 Filtros complementarios (Fecha ya está sincronizada en la barra superior) */}
        <div style={{ padding: '14px 20px 0 20px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px', marginBottom: '14px' }}>
            {/* 1. Chofer Desplegable Buscable */}
            <div>
              <label style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '4px', display: 'block' }}>
                <i className="fa-solid fa-user"></i> Filtrar por Chofer
              </label>
              <SearchableSelect
                options={filtroChoferOptions}
                value={filtroChoferTabla}
                onChange={(val) => {
                  setFiltroChoferTabla(val || '');
                  setCurrentPage(1);
                }}
                placeholder="TODOS LOS CHOFERES"
                searchPlaceholder="Buscar chofer en entregas..."
                allowClear={true}
              />
            </div>

            {/* 3. Compañía Desplegable Buscable */}
            <div>
              <label style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '4px', display: 'block' }}>
                <i className="fa-solid fa-building"></i> 3. Filtrar por Compañía
              </label>
              <SearchableSelect
                options={filtroCompaniaOptions}
                value={filtroCompaniaTabla}
                onChange={(val) => {
                  setFiltroCompaniaTabla(val || '');
                  setCurrentPage(1);
                }}
                placeholder="TODAS LAS COMPAÑÍAS"
                searchPlaceholder="Buscar planta o silo..."
                allowClear={true}
              />
            </div>
          </div>

          {/* Barra de Resumen de Filtro Dinámico */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '10px 14px',
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '8px',
              marginBottom: '14px',
              flexWrap: 'wrap',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', fontSize: '13px' }}>
              <span style={{ color: '#64748b', fontWeight: 600 }}>
                <i className="fa-solid fa-list-check" style={{ marginRight: '6px' }}></i>
                {entregasFiltradas.length} {entregasFiltradas.length === 1 ? 'entrega encontrada' : 'entregas encontradas'}
              </span>
              {filtroChoferTabla && (
                <span style={{ color: '#0284c7', background: '#e0f2fe', padding: '3px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: 700 }}>
                  Chofer: {filtroChoferTabla}
                </span>
              )}
              {filtroCompaniaTabla && (
                <span style={{ color: '#0369a1', background: '#bae6fd', padding: '3px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: 700 }}>
                  Compañía: {filtroCompaniaTabla}
                </span>
              )}
            </div>

            {(filtroChoferTabla || filtroCompaniaTabla || busquedaTabla) && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setFiltroChoferTabla('');
                  setFiltroCompaniaTabla('');
                  setBusquedaTabla('');
                  setCurrentPage(1);
                }}
                style={{ fontSize: '12px', padding: '4px 12px', cursor: 'pointer' }}
              >
                <i className="fa-solid fa-filter-circle-xmark"></i> Limpiar Filtros
              </button>
            )}
          </div>

          {/* Controles de Paginación y Buscador en Vivo */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#64748b' }}>
              <span>Mostrar</span>
              <div style={{ width: '96px' }}>
                <SearchableSelect
                  value={String(pageSize)}
                  onChange={(val) => {
                    setPageSize(Number(val || 25));
                    setCurrentPage(1);
                  }}
                  options={[
                    { value: '10', label: '10' },
                    { value: '25', label: '25' },
                    { value: '50', label: '50' },
                    { value: '-1', label: 'Todos' },
                  ]}
                  placeholder="25"
                />
              </div>
              <span>registros por página</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <label htmlFor="buscarTablaReceptoria" style={{ fontSize: '13px', color: '#64748b', margin: 0 }}>
                Buscar:
              </label>
              <div style={{ position: 'relative', width: '220px' }}>
                <i className="fa-solid fa-search" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', fontSize: '12px', color: '#94a3b8' }}></i>
                <input
                  id="buscarTablaReceptoria"
                  type="text"
                  className="form-input"
                  placeholder="Compañía, chofer, litros..."
                  value={busquedaTabla}
                  onChange={(e) => {
                    setBusquedaTabla(e.target.value);
                    setCurrentPage(1);
                  }}
                  style={{ height: '32px', fontSize: '12px', paddingLeft: '30px' }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* TABLA DE ENTREGAS ORIGINAL */}
        <div className="table-responsive" style={{ margin: 0, padding: '0 20px 10px 20px', overflowX: 'auto' }}>
          <table className="modern-table" style={{ width: '100%', minWidth: '950px', borderCollapse: 'collapse', marginBottom: 0 }}>
            <thead>
              <tr>
                <th
                  onClick={() => {
                    setSortColumn('fecha');
                    setSortAsc(!sortAsc);
                  }}
                  style={{ cursor: 'pointer', userSelect: 'none', width: '110px' }}
                >
                  FECHA <i className="fa-solid fa-sort" style={{ fontSize: '11px', opacity: 0.6 }}></i>
                </th>
                <th
                  onClick={() => {
                    setSortColumn('companiaNombre');
                    setSortAsc(!sortAsc);
                  }}
                  style={{ cursor: 'pointer', userSelect: 'none' }}
                >
                  DESTINO / COMPAÑÍA <i className="fa-solid fa-sort" style={{ fontSize: '11px', opacity: 0.6 }}></i>
                </th>
                <th
                  onClick={() => {
                    setSortColumn('conductorNombre');
                    setSortAsc(!sortAsc);
                  }}
                  style={{ cursor: 'pointer', userSelect: 'none' }}
                >
                  CONDUCTOR <i className="fa-solid fa-sort" style={{ fontSize: '11px', opacity: 0.6 }}></i>
                </th>
                <th style={{ textAlign: 'right', width: '120px' }}>
                  VOL. ORIGEN
                </th>
                <th
                  onClick={() => {
                    setSortColumn('litros');
                    setSortAsc(!sortAsc);
                  }}
                  style={{ cursor: 'pointer', userSelect: 'none', textAlign: 'right', width: '130px' }}
                >
                  ENTREGADO <i className="fa-solid fa-sort" style={{ fontSize: '11px', opacity: 0.6 }}></i>
                </th>
                <th style={{ textAlign: 'center', width: '140px' }}>
                  MERMA / BALANCE
                </th>
                {hasBufala && (
                  <th style={{ textAlign: 'center', width: '110px' }}>
                    TIPO LECHE
                  </th>
                )}
                <th style={{ width: '160px', maxWidth: '160px' }}>OBSERVACIÓN</th>
                <th style={{ width: '110px', minWidth: '110px', textAlign: 'center' }}>ACCIONES</th>
              </tr>
            </thead>
            <tbody>
              {loadingEntregas ? (
                <tr>
                  <td colSpan={hasBufala ? 9 : 8} style={{ textAlign: 'center', padding: '30px', color: '#94a3b8' }}>
                    <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: '20px', marginRight: '8px' }}></i>
                    Cargando entregas de receptoría...
                  </td>
                </tr>
              ) : entregasPaginadas.length === 0 ? (
                <tr>
                  <td colSpan={hasBufala ? 9 : 8} style={{ textAlign: 'center', color: '#94a3b8', padding: '36px' }}>
                    <i className="fa-solid fa-inbox" style={{ fontSize: '28px', marginBottom: '8px', display: 'block', opacity: 0.4 }}></i>
                    No hay entregas registradas para los filtros seleccionados
                  </td>
                </tr>
              ) : (
                entregasPaginadas.map((e) => {
                  const meta = clasificarEntrega(e);
                  const numLitros = Number(e.litros || e.Litros || 0);
                  const numOrigen = Number(e.totalLitrosOrigen != null ? e.totalLitrosOrigen : numLitros);
                  const difLitros = e.diferenciaLitros != null ? Number(e.diferenciaLitros) : null;
                  const pctMerma = e.porcentajeMerma != null ? Math.abs(Number(e.porcentajeMerma)) : (difLitros && numOrigen > 0 ? (Math.abs(difLitros) * 100) / numOrigen : 0);

                  return (
                    <tr
                      key={e.id}
                      style={{
                        background: meta.rowBg,
                        borderLeft: `4px solid ${meta.borderLeft}`,
                        transition: 'background 0.15s ease',
                      }}
                    >
                      {/* 1. FECHA */}
                      <td style={{ whiteSpace: 'nowrap', verticalAlign: 'middle' }}>
                        <strong style={{ color: '#0f172a', fontSize: '13px', fontWeight: 700 }}>
                          {e.fecha ? e.fecha.split('T')[0] : ''}
                        </strong>
                      </td>

                      {/* 2. DESTINO / COMPAÑÍA */}
                      <td style={{ verticalAlign: 'middle' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '4px' }}>
                          <span
                            className="badge"
                            style={{
                              background: meta.badgeBg,
                              color: meta.badgeColor,
                              border: `1px solid ${meta.badgeBorder}`,
                              fontWeight: 700,
                              fontSize: '10.5px',
                              padding: '2px 7px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <i className={meta.icono}></i> {meta.label}
                          </span>
                          {meta.ticketId && (
                            <span
                              className="badge"
                              style={{
                                background: '#e0f2fe',
                                color: '#0369a1',
                                border: '1px solid #7dd3fc',
                                fontWeight: 800,
                                fontSize: '11px',
                                padding: '2px 7px',
                                borderRadius: '5px',
                              }}
                            >
                              <i className="fa-solid fa-ticket"></i> Ticket #{meta.ticketId}
                            </span>
                          )}
                          {meta.ctrlCompId && (
                            <span
                              className="badge"
                              style={{
                                background: '#faf5ff',
                                color: '#7e22ce',
                                border: '1px solid #d8b4fe',
                                fontWeight: 800,
                                fontSize: '11px',
                                padding: '2px 7px',
                                borderRadius: '5px',
                              }}
                            >
                              <i className="fa-solid fa-file-invoice"></i> Ctrl #{meta.ctrlCompId}
                            </span>
                          )}
                        </div>
                        <div style={{ fontWeight: 800, color: meta.titleColor, fontSize: '13.5px' }}>
                          {e.companiaNombre || `Compañía #${e.companiaId}`}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                          <small style={{ color: '#475569', fontWeight: 600 }}>{e.encargado || meta.subLabel}</small>
                        </div>
                        {(() => {
                          const despMatch: any = despachosCompanias.find(
                            (d: any) =>
                              (meta.ctrlCompId && Number(d.id) === Number(meta.ctrlCompId)) ||
                              (meta.ticketId && Number(d.controlRutaId) === Number(meta.ticketId) && Number(d.companiaId) === Number(e.companiaId))
                          );
                          const ocrEst = String(despMatch?.ocrReciboEstado || '').toUpperCase();
                          if (ocrEst !== 'DISCREPANCIA' && ocrEst !== 'ILEGIBLE') return null;
                          const ltsDet = despMatch?.ocrReciboLitrosDetectados;
                          return (
                            <div
                              style={{
                                marginTop: '5px',
                                background: ocrEst === 'DISCREPANCIA' ? '#fef2f2' : '#fffbeb',
                                border: `1px solid ${ocrEst === 'DISCREPANCIA' ? '#fca5a5' : '#fcd34d'}`,
                                color: ocrEst === 'DISCREPANCIA' ? '#b91c1c' : '#92400e',
                                borderRadius: '6px',
                                padding: '3px 7px',
                                fontSize: '10.5px',
                                fontWeight: 800,
                                display: 'inline-block',
                              }}
                              title={despMatch?.ocrReciboMensaje || 'Validar litros contra foto del recibo'}
                            >
                              {ocrEst === 'DISCREPANCIA'
                                ? `⚠️ LITROS Y RECIBO NO COINCIDEN${ltsDet ? ` (Recibo IA: ${Number(ltsDet).toLocaleString('es-VE')} L)` : ''} — VALIDAR`
                                : '⚠️ RECIBO POCO LEGIBLE — POR FAVOR VALIDAR'}
                            </div>
                          );
                        })()}
                      </td>

                      {/* 3. CONDUCTOR */}
                      <td style={{ verticalAlign: 'middle' }}>
                        <div style={{ color: '#1e293b', fontWeight: 700, fontSize: '13px' }}>
                          <i className="fa-solid fa-user-tie" style={{ color: '#64748b', marginRight: '6px' }}></i>
                          {e.conductorNombre || 'Chofer'}
                        </div>
                      </td>

                      {/* 4. VOL. ORIGEN */}
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', verticalAlign: 'middle' }}>
                        <span style={{ fontWeight: 700, fontSize: '13.5px', color: '#475569' }}>
                          {numOrigen > 0 ? numOrigen.toLocaleString('es-VE') : '-'} <small style={{ fontSize: '10.5px', color: '#94a3b8' }}>Lts</small>
                        </span>
                      </td>

                      {/* 5. ENTREGADO (Entradas '+' / Salidas '-') */}
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', verticalAlign: 'middle' }}>
                        <span style={{ fontWeight: 800, fontSize: '14.5px', color: esSalidaMovimiento(e) ? '#dc2626' : meta.litrosColor }}>
                          {esSalidaMovimiento(e) ? '-' : numLitros > 0 ? '+' : ''}{Math.abs(numLitros).toLocaleString('es-VE')}{' '}
                          <small style={{ fontSize: '11px', color: '#475569', fontWeight: 600 }}>Lts</small>
                        </span>
                      </td>

                      {/* 6. MERMA / BALANCE */}
                      <td style={{ textAlign: 'center', whiteSpace: 'nowrap', verticalAlign: 'middle' }}>
                        {difLitros !== null ? (
                          <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
                            <span
                              style={{
                                fontWeight: 800,
                                fontSize: '12px',
                                color: difLitros === 0 ? '#166534' : difLitros > 0 ? '#b45309' : '#047857',
                              }}
                            >
                              {difLitros > 0 ? `-${difLitros.toLocaleString('es-VE')} L` : difLitros < 0 ? `+${Math.abs(difLitros).toLocaleString('es-VE')} L` : '0 L'}
                            </span>
                            <span
                              className="badge"
                              style={{
                                background: pctMerma <= 3.0 ? '#ecfdf5' : '#fef2f2',
                                color: pctMerma <= 3.0 ? '#059669' : '#dc2626',
                                border: `1px solid ${pctMerma <= 3.0 ? '#a7f3d0' : '#fecaca'}`,
                                fontWeight: 800,
                                fontSize: '11px',
                              }}
                            >
                              {pctMerma.toFixed(2)}%
                            </span>
                          </div>
                        ) : (
                          <span style={{ color: '#94a3b8', fontSize: '11px', fontWeight: 600 }}>-</span>
                        )}
                      </td>

                      {/* TIPO DE LECHE (CONDICIONADO AL MÓDULO BÚFALA) */}
                      {hasBufala && (
                        <td style={{ textAlign: 'center', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                          {(() => {
                            const tipo = (e.tipoLeche || 'VACA').toUpperCase();
                            const esBuf = tipo.includes('BUFAL');
                            return (
                              <span
                                className="badge"
                                style={{
                                  background: esBuf ? '#f3e8ff' : '#e0f2fe',
                                  color: esBuf ? '#7e22ce' : '#0369a1',
                                  border: `1px solid ${esBuf ? '#d8b4fe' : '#bae6fd'}`,
                                  fontWeight: 800,
                                  fontSize: '11px',
                                  padding: '3px 8px',
                                  borderRadius: '6px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                }}
                              >
                                {esBuf ? '🐃 BÚFALA' : '🥛 VACA'}
                              </span>
                            );
                          })()}
                        </td>
                      )}

                      {/* 7. OBSERVACIÓN */}
                      <td style={{ verticalAlign: 'middle', width: '160px', maxWidth: '160px', paddingRight: '8px' }}>
                        <span 
                          title={e.observacion || ''}
                          style={{ 
                            color: '#475569', 
                            fontSize: '11.5px', 
                            fontWeight: 500, 
                            display: 'block',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            maxWidth: '155px'
                          }}
                        >
                          {e.observacion || '-'}
                        </span>
                      </td>

                      {/* 8. ACCIONES */}
                      <td style={{ textAlign: 'center', whiteSpace: 'nowrap', verticalAlign: 'middle', width: '110px', minWidth: '110px', paddingLeft: '8px' }}>
                        <div style={{ display: 'flex', gap: '6px', justifyContent: 'center', alignItems: 'center' }}>
                          {(() => {
                            const foto = (e as any).fotoReciboUrl || despachosCompanias.find((d: any) => d.id === meta.ctrlCompId || (meta.ticketId && d.controlRutaId === meta.ticketId))?.fotoReciboUrl;
                            if (!foto) return null;
                            return (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setModalVerFotoRecibo(foto)}
                                title="Ver comprobante / recibo de báscula"
                                style={{ height: '30px', width: '30px', padding: 0, borderRadius: '6px', color: '#16a34a', borderColor: '#86efac', background: '#f0fdf4', cursor: 'pointer' }}
                              >
                                <i className="fa-solid fa-camera" style={{ fontSize: '11.5px' }}></i>
                              </button>
                            );
                          })()}
                          {canDeleteEntregas && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline"
                              onClick={async () => {
                                if (await confirmDeleteOrDeactivate('Eliminar el registro de entrega', `#${e.id}`)) {
                                  eliminarEntregaMutation.mutate(e.id);
                                }
                              }}
                              title="Eliminar entrega"
                              style={{ height: '30px', width: '30px', padding: 0, borderRadius: '6px', color: '#ef4444', borderColor: '#fca5a5', background: '#fff' }}
                            >
                              <i className="fa-solid fa-trash-can" style={{ fontSize: '11px' }}></i>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Paginación Inferior */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '12px 20px',
            borderTop: '1px solid #f1f5f9',
            background: '#ffffff',
            fontSize: '12.5px',
            color: '#64748b',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <div>
            Mostrando{' '}
            <strong>
              {entregasFiltradas.length === 0 ? 0 : (currentPage - 1) * (pageSize === -1 ? entregasFiltradas.length : pageSize) + 1}
            </strong>{' '}
            a{' '}
            <strong>
              {pageSize === -1 ? entregasFiltradas.length : Math.min(currentPage * pageSize, entregasFiltradas.length)}
            </strong>{' '}
            de <strong>{entregasFiltradas.length}</strong> entregas
          </div>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              style={{ height: '30px', padding: '0 10px', fontSize: '11.5px' }}
            >
              Anterior
            </button>
            <span style={{ fontWeight: 700, color: '#0f172a' }}>
              Pág. {currentPage} de {totalPages}
            </span>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              style={{ height: '30px', padding: '0 10px', fontSize: '11.5px' }}
            >
              Siguiente
            </button>
          </div>
        </div>
      </div>

      {/* MODAL NUEVO TICKET SALIDA / ENVÍO */}
      {modalNuevoDespacho && createPortal(
        <div
          className="tzl-sc-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Nuevo Ticket Salida a Compañía"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalNuevoDespacho(false);
          }}
        >
          <div className="tzl-sc-dialog">
            {/* Cabecera Ejecutiva Carbono Fleet Pro */}
            <div className="tzl-af-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div className="tzl-af-header-icon" style={{ background: 'rgba(139, 92, 246, 0.18)', borderColor: 'rgba(167, 139, 250, 0.38)', color: '#c4b5fd' }}>
                  <i className="fa-solid fa-truck-arrow-right"></i>
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16.5px', fontWeight: 800, color: '#ffffff', letterSpacing: '-0.01em' }}>
                    Nuevo Ticket Salida a Compañía
                  </h3>
                  <span style={{ fontSize: '12px', color: '#94a3b8', marginTop: '2px', display: 'block' }}>
                    Despacho desde tanques de receptoría hacia plantas procesadoras (soporta múltiples destinos)
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalNuevoDespacho(false)}
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: '1px solid rgba(148, 163, 184, 0.24)',
                  width: '34px',
                  height: '34px',
                  borderRadius: '10px',
                  color: '#e2e8f0',
                  fontSize: '16px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                aria-label="Cerrar modal"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                setIntentoEmitirSalida(true);
                if (despachoCamionId === 0) {
                  toast.error('Debe seleccionar el camión cisterna asignado.');
                  return;
                }
                if (despachoUsuarioId === 0) {
                  toast.error('Debe seleccionar el conductor asignado.');
                  return;
                }
                if (destinosSalida.length === 0) {
                  toast.error('Debe agregar al menos un destino con compañía y litros válidos.');
                  return;
                }
                for (let i = 0; i < destinosSalida.length; i++) {
                  const d = destinosSalida[i];
                  const compMatch = companias.find((c) => Number(c.id) === Number(d.companiaId) && Boolean(String(c.nombre || '').trim()));
                  if (!d.companiaId || Number(d.companiaId) <= 0 || (companias.length > 0 && !compMatch)) {
                    toast.error(`Destino #${i + 1}: selecciona una compañía de la lista.`);
                    return;
                  }
                  if (!d.litrosDespachados || Number(d.litrosDespachados) <= 0) {
                    toast.error(`Destino #${i + 1} (${compMatch?.nombre || 'Compañía'}): los litros deben ser mayores a 0.`);
                    return;
                  }
                }
                crearDespachosMultiMutation.mutate({
                  fecha: fechaDespacho,
                  camionId: despachoCamionId,
                  usuarioId: despachoUsuarioId,
                  destinos: destinosSalida,
                });
              }}
              style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
            >
              {/* Cuerpo scrollable */}
              <div className="tzl-sc-body">
                {/* SECCIÓN 1: TRANSPORTE Y CONDUCTOR */}
                <div className="tzl-sc-section">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px', paddingBottom: '8px', borderBottom: '1px solid var(--sc-border)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ width: '22px', height: '22px', borderRadius: '6px', background: 'rgba(139, 92, 246, 0.14)', color: '#7c3aed', fontSize: '11px', fontWeight: 900, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                        1
                      </span>
                      <strong style={{ fontSize: '12px', color: 'var(--sc-text)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        Unidad de Transporte y Conductor
                      </strong>
                    </div>
                    {despachoCamionId > 0 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11.5px', fontWeight: 700, flexWrap: 'wrap' }}>
                        <span style={{ padding: '2px 9px', borderRadius: '999px', background: 'rgba(2, 132, 199, 0.12)', color: '#0284c7' }}>
                          <i className="fa-solid fa-gauge-high" style={{ marginRight: '5px' }}></i>
                          Cap: {(camiones.find((c) => c.id === despachoCamionId)?.capacidadLitros || 0).toLocaleString()} L
                        </span>
                        <span style={{ padding: '2px 9px', borderRadius: '999px', background: 'rgba(16, 185, 129, 0.12)', color: '#059669' }}>
                          <i className="fa-solid fa-user-check" style={{ marginRight: '5px' }}></i>
                          {camiones.find((c) => c.id === despachoCamionId)?.choferNombre || 'Sin chofer fijo'}
                        </span>
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--sc-text-sec)', marginBottom: '4px' }}>
                        Fecha del Despacho *
                      </label>
                      <input
                        type="date"
                        value={fechaDespacho}
                        onChange={(e) => setFechaDespacho(e.target.value)}
                        className="form-input w-full"
                        style={{ height: '38px', borderRadius: '9px', fontSize: '13px', fontWeight: 700 }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--sc-text-sec)', marginBottom: '4px' }}>
                        Camión Cisterna *
                      </label>
                      <CamionSelect
                        value={despachoCamionId || undefined}
                        onChange={(val) => {
                          const num = val || 0;
                          setDespachoCamionId(num);
                          const cMatch = camiones.find((c) => c.id === num);
                          if (cMatch && cMatch.usuarioId) {
                            setDespachoUsuarioId(cMatch.usuarioId);
                          }
                        }}
                        placeholder="-- Seleccionar Camión --"
                      />
                      {intentoEmitirSalida && despachoCamionId === 0 && (
                        <span style={{ display: 'block', marginTop: '3px', fontSize: '10.5px', fontWeight: 700, color: '#d97706' }}>
                          <i className="fa-solid fa-triangle-exclamation mr-1"></i>Selecciona un camión cisterna
                        </span>
                      )}
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: 'var(--sc-text-sec)', marginBottom: '4px' }}>
                        Conductor Asignado *
                      </label>
                      <ChoferSelect
                        value={despachoUsuarioId || undefined}
                        onChange={(val) => setDespachoUsuarioId(val || 0)}
                        placeholder="-- Seleccionar Conductor --"
                      />
                      {intentoEmitirSalida && despachoUsuarioId === 0 && (
                        <span style={{ display: 'block', marginTop: '3px', fontSize: '10.5px', fontWeight: 700, color: '#d97706' }}>
                          <i className="fa-solid fa-triangle-exclamation mr-1"></i>Selecciona el conductor
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* SECCIÓN 2: DESTINOS Y PLANTAS A DESPACHAR */}
                <div className="tzl-sc-section">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', paddingBottom: '8px', borderBottom: '1px solid var(--sc-border)', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ width: '22px', height: '22px', borderRadius: '6px', background: 'rgba(16, 185, 129, 0.14)', color: '#059669', fontSize: '11px', fontWeight: 900, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                        2
                      </span>
                      <strong style={{ fontSize: '12px', color: 'var(--sc-text)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        Destinos y Plantas a Despachar
                      </strong>
                      <span style={{ fontSize: '10.5px', fontWeight: 800, background: 'rgba(139, 92, 246, 0.14)', color: '#7c3aed', padding: '2px 8px', borderRadius: '999px' }}>
                        {destinosSalida.length}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const idxSinComp = destinosSalida.findIndex((d) => {
                          const match = companias.find((c) => Number(c.id) === Number(d.companiaId) && Boolean(String(c.nombre || '').trim()));
                          return !d.companiaId || Number(d.companiaId) <= 0 || (companias.length > 0 && !match);
                        });
                        if (idxSinComp !== -1) {
                          setIntentoEmitirSalida(true);
                          toast.warning(`Primero selecciona el nombre de la compañía en el Destino #${idxSinComp + 1} antes de añadir otro destino.`);
                          return;
                        }
                        setDestinosSalida([
                          ...destinosSalida,
                          {
                            id: String(Date.now()),
                            companiaId: 0,
                            litrosDespachados: 0,
                            tipoLeche: 'VACA',
                            numeroGuiaSADA: '',
                            observacion: '',
                          },
                        ]);
                      }}
                      style={{
                        background: 'linear-gradient(135deg, #10b981, #059669)',
                        border: 'none',
                        color: '#ffffff',
                        fontWeight: 800,
                        fontSize: '11.5px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '6px 13px',
                        borderRadius: '8px',
                        boxShadow: '0 2px 8px rgba(16, 185, 129, 0.25)',
                      }}
                    >
                      <i className="fa-solid fa-plus"></i> Añadir Destino
                    </button>
                  </div>

                  {/* Cabecera única de columnas en desktop (ancho optimizado para no truncar Tipo Leche) */}
                  <div className="hidden lg:grid lg:grid-cols-[34px_minmax(220px,1.55fr)_108px_172px_minmax(145px,1fr)_minmax(175px,1.15fr)_34px] gap-2.5 px-3 pb-1.5 text-[10.5px] font-extrabold uppercase tracking-wide" style={{ color: 'var(--sc-muted)' }}>
                    <span className="text-center">#</span>
                    <span>Planta Destino *</span>
                    <span>Litros *</span>
                    <span>Tipo Leche *</span>
                    <span>Guía / Obs</span>
                    <span>Semana Contable</span>
                    <span></span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {destinosSalida.map((dest, idx) => {
                      const compValida = Number(dest.companiaId) > 0 && (companias.length === 0 || companias.some((c) => Number(c.id) === Number(dest.companiaId) && Boolean(String(c.nombre || '').trim())));
                      const litrosValidos = Number(dest.litrosDespachados || 0) > 0;
                      const mostrarErrorComp = intentoEmitirSalida && !compValida;
                      const mostrarErrorLitros = intentoEmitirSalida && !litrosValidos;
                      return (
                      <div
                        key={dest.id}
                        className={`tzl-sc-dest-row ${mostrarErrorComp || mostrarErrorLitros ? 'is-error' : ''}`}
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[34px_minmax(220px,1.55fr)_108px_172px_minmax(145px,1fr)_minmax(175px,1.15fr)_34px] items-start gap-2.5">
                          {/* Número de destino */}
                          <div className="flex items-center justify-between lg:justify-center lg:pt-1.5">
                            <span style={{ display: 'inline-flex', height: '24px', minWidth: '26px', alignItems: 'center', justifyContent: 'center', borderRadius: '7px', background: 'rgba(139, 92, 246, 0.14)', color: '#7c3aed', fontSize: '11px', fontWeight: 800, padding: '0 6px' }}>
                              #{idx + 1}
                            </span>
                            {destinosSalida.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setDestinosSalida(destinosSalida.filter((d) => d.id !== dest.id))}
                                className="inline-flex items-center gap-1 text-xs font-bold text-red-500 lg:hidden"
                                title="Quitar este destino"
                              >
                                <i className="fa-solid fa-trash-can"></i> Quitar
                              </button>
                            )}
                          </div>

                          {/* Compañía Destino */}
                          <div>
                            <label className="mb-0.5 block text-[10.5px] font-bold lg:hidden" style={{ color: 'var(--sc-muted)' }}>Planta Destino *</label>
                            <CompaniaSelect
                              value={dest.companiaId || undefined}
                              onChange={(val) => {
                                const updated = destinosSalida.map((d) =>
                                  d.id === dest.id ? { ...d, companiaId: val || 0 } : d
                                );
                                setDestinosSalida(updated);
                              }}
                              placeholder="-- Seleccionar Planta --"
                            />
                            {mostrarErrorComp && (
                              <span style={{ display: 'block', marginTop: '4px', fontSize: '10.5px', fontWeight: 800, color: '#d97706' }}>
                                <i className="fa-solid fa-triangle-exclamation mr-1"></i>Selecciona una compañía de la lista
                              </span>
                            )}
                          </div>

                          {/* Litros */}
                          <div>
                            <label className="mb-0.5 block text-[10.5px] font-bold lg:hidden" style={{ color: 'var(--sc-muted)' }}>Litros *</label>
                            <input
                              type="number"
                              className="form-input w-full"
                              placeholder="Litros"
                              value={dest.litrosDespachados || ''}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                const updated = destinosSalida.map((d) =>
                                  d.id === dest.id ? { ...d, litrosDespachados: val } : d
                                );
                                setDestinosSalida(updated);
                              }}
                              style={{ height: '38px', fontWeight: 800, fontSize: '14px', padding: '0 10px', borderRadius: '9px' }}
                            />
                            {mostrarErrorLitros && (
                              <span style={{ display: 'block', marginTop: '4px', fontSize: '10.5px', fontWeight: 800, color: '#d97706' }}>
                                <i className="fa-solid fa-triangle-exclamation mr-1"></i>Ingresa litros
                              </span>
                            )}
                          </div>

                          {/* Tipo de Leche */}
                          <div>
                            <label className="mb-0.5 block text-[10.5px] font-bold lg:hidden" style={{ color: 'var(--sc-muted)' }}>Tipo Leche *</label>
                            <TipoLecheSelect
                              value={dest.tipoLeche}
                              onChange={(val) => {
                                const updated = destinosSalida.map((d) =>
                                  d.id === dest.id ? { ...d, tipoLeche: val || 'VACA' } : d
                                );
                                setDestinosSalida(updated);
                              }}
                              allowClear={false}
                            />
                          </div>

                          {/* Guía SADA / Observación */}
                          <div>
                            <label className="mb-0.5 block text-[10.5px] font-bold lg:hidden" style={{ color: 'var(--sc-muted)' }}>Guía SADA / Obs</label>
                            <input
                              type="text"
                              className="form-input w-full"
                              placeholder="Guía / Obs..."
                              value={dest.numeroGuiaSADA}
                              onChange={(e) => {
                                const val = e.target.value;
                                const updated = destinosSalida.map((d) =>
                                  d.id === dest.id ? { ...d, numeroGuiaSADA: val } : d
                                );
                                setDestinosSalida(updated);
                              }}
                              style={{ height: '38px', fontSize: '12.5px', padding: '0 10px', borderRadius: '9px' }}
                            />
                          </div>

                          {/* Semana Operativa Contable */}
                          <div>
                            <label className="mb-0.5 block text-[10.5px] font-bold lg:hidden" style={{ color: 'var(--sc-muted)' }}>Semana Contable (opcional)</label>
                            <SearchableSelect
                              options={ciclosDespachoOptions}
                              value={dest.cicloId ? String(dest.cicloId) : ''}
                              onChange={(val) => {
                                const num = val ? Number(val) : undefined;
                                const updated = destinosSalida.map((d) =>
                                  d.id === dest.id ? { ...d, cicloId: num } : d
                                );
                                setDestinosSalida(updated);
                              }}
                              placeholder="Auto (según fecha)"
                              searchPlaceholder="Buscar semana..."
                              allowClear={Boolean(dest.cicloId)}
                            />
                          </div>

                          {/* Botón Quitar */}
                          <div className="hidden lg:flex lg:justify-center lg:pt-1">
                            {destinosSalida.length > 1 ? (
                              <button
                                type="button"
                                onClick={() => setDestinosSalida(destinosSalida.filter((d) => d.id !== dest.id))}
                                style={{
                                  width: '30px',
                                  height: '30px',
                                  borderRadius: '8px',
                                  border: '1px solid rgba(239, 68, 68, 0.35)',
                                  background: 'rgba(239, 68, 68, 0.1)',
                                  color: '#dc2626',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                }}
                                title="Quitar este destino"
                                aria-label={`Quitar destino ${idx + 1}`}
                              >
                                <i className="fa-solid fa-trash-can text-xs"></i>
                              </button>
                            ) : (
                              <span className="inline-block h-7 w-7" />
                            )}
                          </div>
                        </div>

                        {dest.cicloId ? (
                          <div style={{ fontSize: '10.5px', color: '#7c3aed', fontWeight: 700, marginTop: '6px', paddingLeft: '2px' }}>
                            <i className="fa-solid fa-calendar-week" style={{ marginRight: '4px' }}></i>
                            Imputado a la semana seleccionada (fecha física {fechaDespacho}).
                          </div>
                        ) : null}
                      </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* PIE FIJO DEL MODAL: Resumen + Botones */}
              <div className="tzl-sc-footer">
                {(() => {
                  const camionSel = camiones.find((c) => c.id === despachoCamionId);
                  const cap = camionSel?.capacidadLitros || 0;
                  const totLitros = destinosSalida.reduce((acc, d) => acc + (Number(d.litrosDespachados) || 0), 0);
                  const excede = cap > 0 && totLitros > cap;

                  return (
                    <div
                      style={{
                        background: excede ? 'rgba(239, 68, 68, 0.1)' : 'rgba(16, 185, 129, 0.1)',
                        border: `1px solid ${excede ? 'rgba(239, 68, 68, 0.4)' : 'rgba(16, 185, 129, 0.35)'}`,
                        borderRadius: '10px',
                        padding: '7px 13px',
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '10px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                        <span style={{ fontSize: '11px', color: excede ? '#dc2626' : '#059669', fontWeight: 800, textTransform: 'uppercase' }}>
                          Total:
                        </span>
                        <strong style={{ fontSize: '16px', color: excede ? '#dc2626' : '#059669', fontVariantNumeric: 'tabular-nums' }}>
                          {totLitros.toLocaleString()} Lts
                        </strong>
                        {cap > 0 && (
                          <span style={{ fontSize: '11.5px', color: 'var(--sc-muted)', fontWeight: 600 }}>
                            / {cap.toLocaleString()} Lts
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: '11.5px', color: excede ? '#dc2626' : '#059669', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <i className={`fa-solid ${excede ? 'fa-triangle-exclamation' : 'fa-circle-check'}`}></i>
                        {excede
                          ? `Excede por ${(totLitros - cap).toLocaleString()} Lts`
                          : `Dentro del límite (${destinosSalida.length} destino${destinosSalida.length > 1 ? 's' : ''})`}
                      </span>
                    </div>
                  );
                })()}

                {(() => {
                  const destinosSinComp = destinosSalida.filter((d) => {
                    const match = companias.find((c) => Number(c.id) === Number(d.companiaId) && Boolean(String(c.nombre || '').trim()));
                    return !d.companiaId || Number(d.companiaId) <= 0 || (companias.length > 0 && !match);
                  }).length;

                  return (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      {intentoEmitirSalida && destinosSinComp > 0 && (
                        <span style={{ fontSize: '11.5px', color: '#dc2626', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                          <i className="fa-solid fa-circle-exclamation"></i>
                          {destinosSinComp === 1 ? 'Falta seleccionar 1 compañía' : `Faltan seleccionar ${destinosSinComp} compañías`}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setModalNuevoDespacho(false)}
                        style={{
                          height: '38px',
                          padding: '0 16px',
                          borderRadius: '10px',
                          border: '1px solid var(--sc-border-strong)',
                          background: 'var(--sc-card-bg)',
                          color: 'var(--sc-text-sec)',
                          fontSize: '12.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={crearDespachosMultiMutation.isPending}
                        style={{
                          height: '38px',
                          padding: '0 22px',
                          fontWeight: 800,
                          fontSize: '13px',
                          color: '#ffffff',
                          background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                          border: 'none',
                          borderRadius: '10px',
                          boxShadow: '0 4px 14px rgba(16, 185, 129, 0.32)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '7px',
                          cursor: crearDespachosMultiMutation.isPending ? 'wait' : 'pointer',
                          opacity: crearDespachosMultiMutation.isPending ? 0.65 : 1,
                        }}
                      >
                        <i className={`fa-solid ${crearDespachosMultiMutation.isPending ? 'fa-spinner fa-spin' : 'fa-paper-plane'}`}></i>
                        {crearDespachosMultiMutation.isPending
                          ? 'Emitiendo...'
                          : `Emitir ${destinosSalida.length > 1 ? `${destinosSalida.length} Tickets de Salida` : 'Ticket de Salida'}`}
                      </button>
                    </div>
                  );
                })()}
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL VALIDAR ENTREGA COMPAÑÍA (1:1 V2_3_11_26) */}
      {modalConfirmar && despachoSeleccionado && (() => {
        const despachados = Number(despachoSeleccionado.litrosDespachados || 0);
        const recibidos = Number(litrosConfirmadosInput || 0);
        const dif = despachados - recibidos;
        const mermaPct = despachados > 0 ? ((Math.abs(dif) / despachados) * 100).toFixed(2) : '0.00';
        const tipoDespachoRaw = (despachoSeleccionado.tipoLeche || (despachoSeleccionado as any).TipoLeche || '').toUpperCase();
        const esBufala = tipoDespachoRaw.includes('BUFAL');
        const esAcida = tipoDespachoRaw.includes('ACID') || (despachoSeleccionado.observaciones || '').toUpperCase().includes('ACID');

        return (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 1000,
              background: 'rgba(15, 23, 42, 0.65)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '20px',
            }}
          >
            <div
              className="content-card"
              style={{
                width: '100%',
                maxWidth: '560px',
                background: '#ffffff',
                borderRadius: '16px',
                padding: 0,
                overflow: 'hidden',
                boxShadow: '0 20px 25px -5px rgba(0,0,0,0.2)',
                border: '1px solid #cbd5e1',
              }}
            >
              {/* CABECERA */}
              <div
                style={{
                  padding: '16px 20px',
                  background: 'linear-gradient(135deg, #059669, #047857)',
                  color: '#ffffff',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#ffffff', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <i className="fa-solid fa-clipboard-check"></i> Validar Entrega en Compañías / Destinos
                </h3>
                <button
                  type="button"
                  onClick={() => setModalConfirmar(false)}
                  style={{ background: 'transparent', border: 'none', color: '#ffffff', fontSize: '18px', cursor: 'pointer' }}
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  let ltsAConfirmar = Number(litrosConfirmadosInput) > 0
                    ? Number(litrosConfirmadosInput)
                    : Number(despachoSeleccionado.litrosDespachados || (despachoSeleccionado as any).LitrosDespachados || 0);

                  let estadoOcrFinal: string | null = ocrReciboCompania?.estado || null;
                  let litrosOcrFinal: number | null = ocrReciboCompania?.litrosDetectados ?? null;
                  let msgOcrFinal: string | null = ocrReciboCompania?.mensaje || null;

                  // Verificación Gemini IA antes de confirmar si hay foto del recibo de compañía
                  if (fotoReciboConfirmar && navigator.onLine) {
                    let resOcr = ocrReciboCompania;
                    if (!resOcr) {
                      setAnalizandoReciboCompania(true);
                      try {
                        const r = await operacionesApi.ocrReciboCompania({
                          imagenBase64: fotoReciboConfirmar,
                          companiaId: despachoSeleccionado.companiaId,
                          litrosIngresados: ltsAConfirmar,
                          litrosDespachados: despachados,
                          companiaNombre: despachoSeleccionado.nombreCompania || '',
                        });
                        if (r?.activo) {
                          resOcr = {
                            estado: r.estado ?? null,
                            litrosDetectados: r.litrosDetectados ?? null,
                            mensaje: r.mensaje ?? null,
                          };
                          setOcrReciboCompania(resOcr);
                        }
                      } catch {
                        // Continuar sin bloquear si falla red
                      } finally {
                        setAnalizandoReciboCompania(false);
                      }
                    }

                    if (resOcr?.litrosDetectados && resOcr.litrosDetectados > 0) {
                      const diffIa = Math.abs(resOcr.litrosDetectados - ltsAConfirmar);
                      if (diffIa > 0.5) {
                        const ltsRecibo = Math.round(resOcr.litrosDetectados);
                        const difMerma = ltsRecibo - ltsAConfirmar;
                        const compNom = despachoSeleccionado.nombreCompania || 'la compañía';
                        const sw = await Swal.fire({
                          icon: 'warning',
                          title: '⚠️ Recibo de Compañía No Coincide',
                          html: `<div style="text-align:left;font-size:13.5px;line-height:1.5">
                            <p style="margin:0 0 8px">Gemini IA leyó el recibo de <strong>${compNom}</strong>:</p>
                            <div style="background:#fef2f2;border:1.5px solid #fca5a5;border-radius:10px;padding:10px 12px;margin-bottom:8px">
                              <div>📄 <strong>Recibo indica:</strong> <span style="color:#059669;font-weight:900;font-size:15px">${ltsRecibo.toLocaleString('es-VE')} L</span></div>
                              <div>⌨️ <strong>Ingresaste:</strong> <span style="color:#dc2626;font-weight:900">${ltsAConfirmar.toLocaleString('es-VE')} L</span></div>
                              <div>📉 <strong>Diferencia:</strong> <strong>${difMerma > 0 ? `+${difMerma}` : difMerma} L</strong></div>
                            </div>
                            <p style="margin:0;color:#475569;font-size:12.5px">¿Deseas corregir automáticamente a los <strong>${ltsRecibo.toLocaleString('es-VE')} L</strong> del recibo?</p>
                          </div>`,
                          showDenyButton: true,
                          showCancelButton: true,
                          confirmButtonText: `✅ Usar ${ltsRecibo.toLocaleString('es-VE')} L del recibo`,
                          denyButtonText: `Mantener ${ltsAConfirmar.toLocaleString('es-VE')} L`,
                          cancelButtonText: 'Cancelar',
                          confirmButtonColor: '#059669',
                          denyButtonColor: '#d97706',
                        });
                        if (sw.isDismissed) return;
                        if (sw.isConfirmed) {
                          ltsAConfirmar = ltsRecibo;
                          setLitrosConfirmadosInput(ltsRecibo);
                          estadoOcrFinal = 'COINCIDE';
                          litrosOcrFinal = ltsRecibo;
                          msgOcrFinal = `Litros ajustados automáticamente según recibo IA (${ltsRecibo} L).`;
                        } else if (sw.isDenied) {
                          estadoOcrFinal = 'DISCREPANCIA';
                          litrosOcrFinal = resOcr.litrosDetectados;
                          msgOcrFinal = `Litros registrados (${ltsAConfirmar} L) y recibo (${ltsRecibo} L) no coinciden.`;
                        }
                      } else {
                        estadoOcrFinal = 'COINCIDE';
                        litrosOcrFinal = resOcr.litrosDetectados;
                        msgOcrFinal = resOcr.mensaje || `Recibo verificado con IA (${resOcr.litrosDetectados} L).`;
                      }
                    } else if (resOcr?.estado === 'ILEGIBLE') {
                      const swIleg = await Swal.fire({
                        icon: 'question',
                        title: '🔎 Confirmar Litros del Recibo',
                        text: `${resOcr.mensaje || 'No se pudo leer con claridad el recibo.'}\n\n¿Confirmas que la compañía recibió exactamente ${ltsAConfirmar.toLocaleString('es-VE')} L?`,
                        showCancelButton: true,
                        confirmButtonText: `Sí, confirmar ${ltsAConfirmar.toLocaleString('es-VE')} L`,
                        cancelButtonText: 'Revisar',
                        confirmButtonColor: '#2563eb',
                      });
                      if (!swIleg.isConfirmed) return;
                      estadoOcrFinal = 'ILEGIBLE';
                      msgOcrFinal = resOcr.mensaje || 'Recibo poco legible; confirmado manualmente.';
                    }
                  }

                  validarMutation.mutate({
                    id: despachoSeleccionado.id,
                    litros: ltsAConfirmar,
                    obs: obsConfirmacionInput,
                    fotoReciboUrl: fotoReciboConfirmar || undefined,
                    ocrReciboEstado: estadoOcrFinal,
                    ocrReciboLitrosDetectados: litrosOcrFinal,
                    ocrReciboMensaje: msgOcrFinal,
                  });
                }}
                style={{ padding: '20px', maxHeight: '85vh', overflowY: 'auto' }}
              >
                {/* BANNER DE INFORMACIÓN DEL TICKET (PURPLE GRADIENT 1:1) */}
                <div style={{ background: 'linear-gradient(135deg, #faf5ff, #f3e8ff)', border: '1.5px solid #d8b4fe', borderRadius: '12px', padding: '12px 16px', marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '5px', fontSize: '12.5px' }}>
                    <span><strong>Ticket de Salida:</strong> <span style={{ color: '#7e22ce', fontWeight: 800 }}>#{despachoSeleccionado.id}</span></span>
                    <span><strong>Fecha:</strong> {despachoSeleccionado.fecha ? new Date(despachoSeleccionado.fecha).toLocaleDateString('es-VE') : hoyStr}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '5px', fontSize: '12.5px' }}>
                    <span><strong>Conductor:</strong> <strong style={{ color: '#6b21a8' }}>{despachoSeleccionado.nombreConductor || (despachoSeleccionado as any).conductorNombre || 'Chofer'}</strong></span>
                    <span><strong>Destino Inicial:</strong> <strong>{despachoSeleccionado.nombreCompania || `Planta #${despachoSeleccionado.companiaId}`}</strong></span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px', fontSize: '12.5px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <strong>Tipo Despachado:</strong>
                      <span className="badge" style={{ background: esBufala ? '#faf5ff' : '#eff6ff', color: esBufala ? '#7e22ce' : '#1d4ed8', border: `1px solid ${esBufala ? '#d8b4fe' : '#bfdbfe'}`, fontWeight: 800, padding: '2px 8px', borderRadius: '6px' }}>
                        {esBufala ? '🐃 BÚFALA' : '🥛 VACA'}
                      </span>
                      {esAcida && (
                        <span className="badge" style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fca5a5', fontWeight: 800, padding: '2px 6px', borderRadius: '6px' }}>
                          ⚠️ ÁCIDA
                        </span>
                      )}
                    </div>
                    <span><strong>Ticket Estado:</strong> <span className="badge" style={{ background: '#faf5ff', color: '#9333ea', border: '1px solid #d8b4fe', fontWeight: 700, padding: '2px 8px', borderRadius: '6px' }}>EN VÍA</span></span>
                  </div>
                  <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed #d8b4fe', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 700, color: '#7e22ce', fontSize: '13px' }}>Litros Despachados:</span>
                    <strong style={{ fontSize: '18px', color: '#9333ea', fontWeight: 900 }}>{despachados.toLocaleString('es-VE')} Lts</strong>
                  </div>
                </div>

                {/* CAMPO DE LITROS CONFIRMADOS */}
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 800, color: '#1e293b', marginBottom: '6px' }}>
                    Litros Confirmados / Recibidos por Planta *
                  </label>
                  <input
                    type="number"
                    className="form-input"
                    required
                    value={litrosConfirmadosInput || ''}
                    onChange={(e) => setLitrosConfirmadosInput(Number(e.target.value))}
                    style={{ height: '44px', fontWeight: 900, fontSize: '18px', color: '#059669', background: '#ecfdf5', border: '1.5px solid #a7f3d0', borderRadius: '10px' }}
                    min="0"
                    placeholder="0"
                  />
                </div>

                {/* INDICADOR EN VIVO DE DIFERENCIA / MERMA / SOBRANTE + SEMÁFORO DE TOLERANCIA */}
                <div style={{ marginBottom: '10px' }}>
                  <SemaforoToleranciaBadge
                    litrosEsperados={despachados}
                    litrosReales={Number(litrosConfirmadosInput || 0)}
                    etiqueta="Semáforo Tolerancia"
                  />
                </div>
                <div
                  style={{
                    marginBottom: '16px',
                    background: dif === 0 ? '#f0fdf4' : dif > 0 ? '#fffbeb' : '#eff6ff',
                    border: `1.5px solid ${dif === 0 ? '#86efac' : dif > 0 ? '#fde68a' : '#bfdbfe'}`,
                    borderRadius: '10px',
                    padding: '12px 14px',
                    fontSize: '13px',
                    boxShadow: '0 2px 6px rgba(0,0,0,0.02)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 700, color: dif === 0 ? '#166534' : dif > 0 ? '#b45309' : '#1e40af' }}>
                      Total Recibido: <strong style={{ fontSize: '15px', color: '#0f172a' }}>{recibidos.toLocaleString('es-VE')} Lts</strong>
                    </span>
                    <strong
                      style={{
                        fontSize: '14px',
                        fontWeight: 800,
                        color: dif === 0 ? '#16a34a' : dif > 0 ? '#d97706' : '#2563eb',
                      }}
                    >
                      {dif === 0
                        ? 'Diferencia: 0 Lts (0.00%)'
                        : dif > 0
                        ? `Falla / Merma: -${dif.toLocaleString('es-VE')} Lts (${mermaPct}%)`
                        : `Sobrante: +${Math.abs(dif).toLocaleString('es-VE')} Lts (${mermaPct}%)`}
                    </strong>
                  </div>
                  <div style={{ fontSize: '12px', color: dif === 0 ? '#15803d' : dif > 0 ? '#b45309' : '#1d4ed8', marginTop: '4px', fontWeight: 600 }}>
                    {dif === 0 && (
                      <>
                        <i className="fa-solid fa-circle-check"></i> Entrega 100% exacta sin variación.
                      </>
                    )}
                    {dif > 0 && (
                      <>
                        <i className="fa-solid fa-triangle-exclamation"></i> Se registrará una merma / faltante de leche de {dif.toLocaleString('es-VE')} litros.
                      </>
                    )}
                    {dif < 0 && (
                      <>
                        <i className="fa-solid fa-circle-info"></i> Se registrará un excedente de leche de {Math.abs(dif).toLocaleString('es-VE')} litros.
                      </>
                    )}
                  </div>
                </div>

                {/* ADJUNTAR FOTO RECIBO DE PLANTA (OPCIONAL) */}
                <div style={{ marginBottom: '14px', background: '#f8fafc', padding: '10px 12px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#047857', marginBottom: '6px' }}>
                    <i className="fa-solid fa-camera" style={{ marginRight: '5px' }}></i>
                    ADJUNTAR IMAGEN / RECIBO DE ENTREGA (OPCIONAL)
                  </label>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      try {
                        const base64 = await comprimirImagenArchivo(file);
                        setFotoReciboConfirmar(base64);
                        setOcrReciboCompania(null);
                        toast.success('Imagen adjuntada correctamente');
                        if (navigator.onLine && despachoSeleccionado) {
                          setAnalizandoReciboCompania(true);
                          const ltsAct = Number(litrosConfirmadosInput || despachoSeleccionado.litrosDespachados || 0);
                          operacionesApi
                            .ocrReciboCompania({
                              imagenBase64: base64,
                              companiaId: despachoSeleccionado.companiaId,
                              litrosIngresados: ltsAct > 0 ? ltsAct : undefined,
                              litrosDespachados: despachados,
                              companiaNombre: despachoSeleccionado.nombreCompania || '',
                            })
                            .then((res) => {
                              if (res?.activo) {
                                setOcrReciboCompania({
                                  estado: res.estado ?? null,
                                  litrosDetectados: res.litrosDetectados ?? null,
                                  mensaje: res.mensaje ?? null,
                                });
                              }
                            })
                            .catch(() => {})
                            .finally(() => setAnalizandoReciboCompania(false));
                        }
                      } catch {
                        toast.error('No se pudo procesar la imagen');
                      }
                    }}
                    style={{ fontSize: '12px', width: '100%' }}
                  />
                  {fotoReciboConfirmar && (
                    <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <img src={fotoReciboConfirmar} alt="Recibo de salida" style={{ height: '56px', borderRadius: '6px', border: '1px solid #cbd5e1' }} />
                        <button
                          type="button"
                          onClick={() => {
                            setFotoReciboConfirmar('');
                            setOcrReciboCompania(null);
                          }}
                          style={{ fontSize: '11.5px', color: '#e11d48', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700 }}
                        >
                          Quitar imagen
                        </button>
                      </div>
                      {analizandoReciboCompania && (
                        <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', padding: '7px 10px' }}>
                          <i className="fa-solid fa-spinner fa-spin mr-1.5"></i> Gemini IA leyendo litros del recibo de compañía...
                        </div>
                      )}
                      {!analizandoReciboCompania && ocrReciboCompania && (() => {
                        const det = ocrReciboCompania.litrosDetectados;
                        const ltsAct = Number(litrosConfirmadosInput || 0);
                        const difIa = det && det > 0 ? Math.abs(det - ltsAct) : null;
                        const coincideVivo = difIa !== null ? difIa <= 0.5 : ocrReciboCompania.estado === 'COINCIDE';
                        const esDisc = difIa !== null ? difIa > 0.5 : ocrReciboCompania.estado === 'DISCREPANCIA';
                        return (
                          <div
                            style={{
                              fontSize: '12px',
                              fontWeight: 700,
                              borderRadius: '10px',
                              padding: '8px 10px',
                              background: coincideVivo ? '#f0fdf4' : esDisc ? '#fef2f2' : '#fffbeb',
                              border: `1.5px solid ${coincideVivo ? '#86efac' : esDisc ? '#fca5a5' : '#fcd34d'}`,
                              color: coincideVivo ? '#166534' : esDisc ? '#b91c1c' : '#92400e',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '6px',
                            }}
                          >
                            <div>
                              {coincideVivo
                                ? `✅ Recibo verificado con IA: coincide con ${det ? Number(det).toLocaleString('es-VE') : ltsAct.toLocaleString('es-VE')} L.`
                                : esDisc && det
                                  ? `⚠️ El recibo indica ${Math.round(det).toLocaleString('es-VE')} L, pero tienes escrito ${ltsAct.toLocaleString('es-VE')} L (diferencia: ${(Math.round(det) - ltsAct) > 0 ? '+' : ''}${Math.round(det) - ltsAct} L).`
                                  : `🔎 ${ocrReciboCompania.mensaje || 'No se pudo leer con claridad el recibo. Confirma los litros.'}`}
                            </div>
                            {esDisc && det && det > 0 && (
                              <button
                                type="button"
                                onClick={() => setLitrosConfirmadosInput(Math.round(det))}
                                style={{
                                  alignSelf: 'flex-start',
                                  background: '#059669',
                                  color: '#ffffff',
                                  border: 'none',
                                  borderRadius: '8px',
                                  padding: '5px 12px',
                                  fontSize: '11.5px',
                                  fontWeight: 800,
                                  cursor: 'pointer',
                                }}
                              >
                                ✅ Usar {Math.round(det).toLocaleString('es-VE')} L del recibo
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>

                {/* OBSERVACIONES */}
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    OBSERVACIÓN GENERAL / TICKET DE PESAJE COMPAÑÍA
                  </label>
                  <textarea
                    className="form-input"
                    rows={2}
                    placeholder="Ej: Pesaje conforme según ticket #..."
                    value={obsConfirmacionInput}
                    onChange={(e) => setObsConfirmacionInput(e.target.value)}
                    style={{ width: '100%', resize: 'none', borderRadius: '8px' }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', paddingTop: '10px', borderTop: '1px solid #e2e8f0' }}>
                  {despachoSeleccionado.controlRutaId ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => handleDevolverTicketAlChofer(Number(despachoSeleccionado.controlRutaId))}
                      disabled={devolverAlChoferMutation.isPending}
                      style={{
                        height: '40px',
                        padding: '0 16px',
                        fontWeight: 800,
                        fontSize: '12px',
                        background: '#fff1f2',
                        color: '#be123c',
                        border: '1px solid #fecdd3',
                        borderRadius: '8px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        cursor: 'pointer',
                      }}
                      title="Devolver ticket al chofer para que agregue o modifique fincas"
                    >
                      <i className="fa-solid fa-arrow-rotate-left"></i>
                      {devolverAlChoferMutation.isPending ? 'Devolviendo...' : 'Devolver al Chofer'}
                    </button>
                  ) : <div />}

                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => setModalConfirmar(false)}
                      style={{ height: '40px', padding: '0 18px', fontWeight: 700 }}
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={validarMutation.isPending}
                      style={{
                        height: '40px',
                        padding: '0 22px',
                        fontWeight: 800,
                        background: 'linear-gradient(135deg, #059669, #047857)',
                        border: 'none',
                        borderRadius: '8px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        boxShadow: '0 2px 6px rgba(5,150,105,0.3)',
                      }}
                    >
                      <i className="fa-solid fa-check-double"></i>
                      {validarMutation.isPending ? 'Validando...' : 'Confirmar y Conciliar Entrega'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL EDITAR TICKET SALIDA / FECHA */}
      {modalEditarDespacho && despachoAEditar && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1050,
            background: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <div
            className="content-card"
            style={{
              width: '100%',
              maxWidth: '520px',
              background: '#ffffff',
              borderRadius: '16px',
              padding: 0,
              overflow: 'hidden',
              boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
            }}
          >
            <div
              style={{
                padding: '16px 20px',
                background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                color: '#ffffff',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#ffffff' }}>
                  <i className="fa-solid fa-pen-to-square"></i> Editar Ticket de Salida #{despachoAEditar.id}
                </h3>
                <span style={{ fontSize: '11px', color: '#bfdbfe' }}>
                  Modifica la fecha de emisión o el volumen despachado
                </span>
              </div>
              <button
                type="button"
                onClick={() => setModalEditarDespacho(false)}
                style={{ background: 'transparent', border: 'none', color: '#ffffff', fontSize: '18px', cursor: 'pointer' }}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (despachoAEditar.litrosDespachados <= 0) {
                  toast.error('Los litros despachados deben ser mayores a 0');
                  return;
                }
                actualizarDespachoMutation.mutate({
                  id: despachoAEditar.id,
                  fecha: despachoAEditar.fecha,
                  litrosDespachados: Number(despachoAEditar.litrosDespachados),
                  tipoLeche: despachoAEditar.tipoLeche || 'VACA',
                  observacion: despachoAEditar.observacion,
                  cicloId: despachoAEditar.cicloId ? Number(despachoAEditar.cicloId) : undefined
                });
              }}
              style={{ padding: '20px' }}
            >
              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  Fecha de Despacho / Ticket *
                </label>
                <input
                  type="date"
                  className="form-input"
                  required
                  value={despachoAEditar.fecha}
                  onChange={(e) => setDespachoAEditar({ ...despachoAEditar, fecha: e.target.value })}
                  style={{ height: '38px', width: '100%', fontWeight: 700 }}
                />
              </div>

              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#6b21a8', marginBottom: '6px' }}>
                  <i className="fa-solid fa-calendar-week" style={{ marginRight: '5px' }}></i>
                  Semana Operativa (Ciclo Contable)
                </label>
                <SearchableSelect
                  options={ciclosDespachoOptions}
                  value={despachoAEditar.cicloId ? String(despachoAEditar.cicloId) : ''}
                  onChange={(val) =>
                    setDespachoAEditar({ ...despachoAEditar, cicloId: val ? Number(val) : undefined })
                  }
                  placeholder="Automático (según fecha del despacho)"
                  searchPlaceholder="Buscar semana..."
                />
                <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '4px' }}>
                  Permite imputar este despacho al cierre de la semana anterior o a la semana siguiente sin alterar su fecha física.
                </div>
              </div>

              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  Litros Despachados *
                </label>
                <input
                  type="number"
                  className="form-input"
                  required
                  min={1}
                  value={despachoAEditar.litrosDespachados || ''}
                  onChange={(e) => setDespachoAEditar({ ...despachoAEditar, litrosDespachados: Number(e.target.value) })}
                  style={{ height: '38px', width: '100%', fontWeight: 800, color: '#2563eb' }}
                />
              </div>

              {hasBufala && (
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Tipo de Leche
                  </label>
                  <TipoLecheSelect
                    value={despachoAEditar.tipoLeche || 'VACA'}
                    onChange={(val) => setDespachoAEditar({ ...despachoAEditar, tipoLeche: val })}
                    allowClear={false}
                  />
                </div>
              )}

              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  Observación / Motivo de Corrección
                </label>
                <textarea
                  className="form-input"
                  rows={2}
                  value={despachoAEditar.observacion || ''}
                  onChange={(e) => setDespachoAEditar({ ...despachoAEditar, observacion: e.target.value })}
                  placeholder="Ej: Corrección de fecha emitida por error de digitación"
                  style={{ width: '100%', resize: 'none' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setModalEditarDespacho(false)}
                  style={{ height: '38px', padding: '0 16px' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={actualizarDespachoMutation.isPending}
                  style={{ height: '38px', padding: '0 18px', fontWeight: 700 }}
                >
                  {actualizarDespachoMutation.isPending ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL VISUALIZADOR DE RECIBO / COMPROBANTE SUBIDO POR EL CHOFER */}
      {modalVerFotoRecibo && (
        <div
          onClick={() => setModalVerFotoRecibo(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 99999,
            background: 'rgba(15, 23, 42, 0.85)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              borderRadius: '16px',
              maxWidth: '650px',
              width: '100%',
              overflow: 'hidden',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.4)',
              display: 'flex',
              flexDirection: 'column',
              maxHeight: '90vh',
            }}
          >
            <div
              style={{
                padding: '14px 20px',
                borderBottom: '1px solid #e2e8f0',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                background: '#0f172a',
                color: '#ffffff',
              }}
            >
              <strong style={{ fontSize: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <i className="fa-solid fa-camera text-emerald-400"></i> Comprobante / Recibo de Báscula del Chofer
              </strong>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setRotacionWebFoto((prev) => (prev + 90) % 360)}
                  style={{
                    background: 'rgba(255, 255, 255, 0.15)',
                    border: '1px solid rgba(255, 255, 255, 0.25)',
                    color: '#ffffff',
                    borderRadius: '6px',
                    padding: '4px 10px',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                  title="Girar imagen 90°"
                >
                  <i className="fa-solid fa-rotate-right"></i>
                  <span>Rotar ({rotacionWebFoto}°)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModalVerFotoRecibo(null);
                    setRotacionWebFoto(0);
                  }}
                  style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '18px', cursor: 'pointer' }}
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>
            </div>
            <div style={{ padding: '12px', background: '#020617', display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '300px', overflow: 'hidden' }}>
              <img
                src={modalVerFotoRecibo}
                alt="Recibo Chofer"
                style={{
                  maxWidth: '100%',
                  maxHeight: '72vh',
                  objectFit: 'contain',
                  borderRadius: '8px',
                  transform: `rotate(${rotacionWebFoto}deg)`,
                  transition: 'transform 0.25s ease',
                }}
              />
            </div>
            <div style={{ padding: '12px 20px', background: '#f8fafc', display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setModalVerFotoRecibo(null);
                  setRotacionWebFoto(0);
                }}
                style={{ height: '36px', padding: '0 16px', fontWeight: 700 }}
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL AUDITORÍA Y VALIDACIÓN DE LITROS DE FINCAS ANTES DE RECEPTORÍA */}
      {modalValidarFincasTicket && viajeParaRecibir && (() => {
        const estAuditCheck = String(viajeParaRecibir.estado || '').toUpperCase().trim();
        const isTicketAuditReadOnly =
          Number(viajeParaRecibir.procesoActualId || 1) >= 4 ||
          estAuditCheck === 'FINALIZADO' ||
          estAuditCheck === 'CONFIRMADO' ||
          estAuditCheck === 'ENTREGADO';
        const conductorReal = resolverConductorViaje(viajeParaRecibir);
        const fechaTicketFmt = formatearFechaTicketModal(viajeParaRecibir, despachoSeleccionado);
        const litrosReportadosTicket = Number(viajeParaRecibir.totalLitrosRecogidos || viajeParaRecibir.totalLitrosFinca || 0);
        const litrosValidadosTotal = fincasViajeVerificar
          .filter((f, idx) => fincasVerificadasIds.has(Number(f.id || f.fincaId || idx)))
          .reduce((acc, f) => acc + Number(f.litros || f.litrosLeche || 0), 0);
        const totalFincasVal = fincasViajeVerificar.length;
        const validadasCount = fincasVerificadasIds.size;
        const progresoPct = totalFincasVal > 0 ? Math.round((validadasCount / totalFincasVal) * 100) : 0;
        const completoVal = validadasCount === totalFincasVal && totalFincasVal > 0;
        const fincasConDiscrepancia = fincasViajeVerificar.filter(
          (f: any) => String(f.ocrReciboEstado || f.OcrReciboEstado || '').toUpperCase() === 'DISCREPANCIA'
        );

        return createPortal(
          <div
            className="tzl-vf-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`Validación de Litros y Recibos por Finca — Ticket #${viajeParaRecibir.id}`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setModalValidarFincasTicket(false);
            }}
          >
            <div className="tzl-vf-dialog">
              {/* CABECERA EJECUTIVA CARBONO FLEET PRO */}
              <div className={`tzl-vf-header ${isTicketAuditReadOnly ? 'is-readonly' : ''}`}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                    <div
                      className="tzl-af-header-icon"
                      style={
                        isTicketAuditReadOnly
                          ? { background: 'rgba(16, 185, 129, 0.2)', borderColor: 'rgba(52, 211, 153, 0.42)', color: '#6ee7b7' }
                          : { background: 'rgba(56, 189, 248, 0.18)', borderColor: 'rgba(56, 189, 248, 0.38)', color: '#7dd3fc' }
                      }
                    >
                      <i className={`fa-solid ${isTicketAuditReadOnly ? 'fa-circle-check' : 'fa-clipboard-check'}`}></i>
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <h3 style={{ margin: 0, fontSize: '16.5px', fontWeight: 800, color: '#ffffff', letterSpacing: '-0.01em' }}>
                          {isTicketAuditReadOnly ? 'Auditoría de Fincas Confirmadas' : 'Validación de Litros y Recibos por Finca'}
                        </h3>
                        <span
                          style={{
                            padding: '2px 9px',
                            borderRadius: '999px',
                            fontSize: '11px',
                            fontWeight: 800,
                            background: isTicketAuditReadOnly ? 'rgba(52, 211, 153, 0.22)' : 'rgba(59, 130, 246, 0.26)',
                            border: isTicketAuditReadOnly ? '1px solid rgba(52, 211, 153, 0.45)' : '1px solid rgba(96, 165, 250, 0.45)',
                            color: '#ffffff',
                          }}
                        >
                          Ticket #{viajeParaRecibir.id}
                        </span>
                      </div>
                      <span style={{ fontSize: '11.5px', color: '#94a3b8', display: 'block', marginTop: '2px' }}>
                        {isTicketAuditReadOnly
                          ? 'Registro histórico auditado en Receptoría'
                          : 'Verificación de recibos y volumen recolectado antes de recepción en silos'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setModalValidarFincasTicket(false)}
                    style={{
                      background: 'rgba(255, 255, 255, 0.08)',
                      border: '1px solid rgba(148, 163, 184, 0.24)',
                      width: '34px',
                      height: '34px',
                      borderRadius: '10px',
                      color: '#e2e8f0',
                      fontSize: '16px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                    aria-label="Cerrar modal"
                  >
                    <i className="fa-solid fa-xmark"></i>
                  </button>
                </div>

                {/* Franja de metadatos del Ticket: Fecha, Conductor, Cisterna y Reportado */}
                <div className="tzl-vf-meta-strip">
                  <span className="tzl-vf-meta-pill is-date">
                    <i className="fa-regular fa-calendar"></i>
                    <span>Fecha Ticket:</span>
                    <strong>{fechaTicketFmt}</strong>
                  </span>
                  <span className="tzl-vf-meta-pill is-driver">
                    <i className="fa-solid fa-user-tie"></i>
                    <span>Conductor:</span>
                    <strong>{conductorReal}</strong>
                  </span>
                  <span className="tzl-vf-meta-pill">
                    <i className="fa-solid fa-truck"></i>
                    <span>Cisterna:</span>
                    <strong>{viajeParaRecibir.camionPlaca || 'Camión Cisterna'}</strong>
                  </span>
                  <span className="tzl-vf-meta-pill is-liters">
                    <i className="fa-solid fa-droplet"></i>
                    <span>Reportado:</span>
                    <strong>{litrosReportadosTicket.toLocaleString()} Lts</strong>
                  </span>
                  {viajeParaRecibir.nombreCompaniaDestino && (
                    <span className="tzl-vf-meta-pill">
                      <i className="fa-solid fa-industry"></i>
                      <span>Destino:</span>
                      <strong>{viajeParaRecibir.nombreCompaniaDestino}</strong>
                    </span>
                  )}
                </div>
              </div>

              {/* CONTENIDO DEL MODAL */}
              <div className="tzl-vf-body">
                {/* Banner de instrucción compacto */}
                <div className={`tzl-vf-callout ${isTicketAuditReadOnly ? 'is-readonly' : ''}`}>
                  <i className={`fa-solid ${isTicketAuditReadOnly ? 'fa-lock' : 'fa-circle-info'}`} style={{ fontSize: '13.5px', flexShrink: 0 }}></i>
                  <span>
                    {isTicketAuditReadOnly ? (
                      <>
                        <strong>Auditoría de Solo Lectura:</strong> Este ticket ya fue confirmado y finalizado en Receptoría. No admite nuevas confirmaciones, diferimientos ni devoluciones.
                      </>
                    ) : (
                      <>
                        <strong>Paso 1:</strong> Confirme que los litros y recibos coincidan antes de dar entrada a Receptoría (o difiera al siguiente ciclo si aplica).
                      </>
                    )}
                  </span>
                </div>

                {/* KPIs de Control */}
                <div className="tzl-vf-kpis">
                  <div className="tzl-vf-kpi">
                    <div>
                      <div className="tzl-vf-kpi-label">Fincas</div>
                      <div className="tzl-vf-kpi-value">{totalFincasVal}</div>
                    </div>
                    <span style={{ width: '32px', height: '32px', borderRadius: '9px', background: 'rgba(100, 116, 139, 0.12)', color: 'var(--vf-muted)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px' }}>
                      <i className="fa-solid fa-tractor"></i>
                    </span>
                  </div>
                  <div className="tzl-vf-kpi">
                    <div>
                      <div className="tzl-vf-kpi-label">Validadas</div>
                      <div className="tzl-vf-kpi-value" style={{ color: completoVal ? '#10b981' : '#3b82f6' }}>
                        {validadasCount}/{totalFincasVal}
                      </div>
                    </div>
                    <span style={{ width: '32px', height: '32px', borderRadius: '9px', background: completoVal ? 'rgba(16, 185, 129, 0.14)' : 'rgba(59, 130, 246, 0.14)', color: completoVal ? '#10b981' : '#3b82f6', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px' }}>
                      <i className="fa-solid fa-list-check"></i>
                    </span>
                  </div>
                  <div className="tzl-vf-kpi">
                    <div>
                      <div className="tzl-vf-kpi-label">Litros Val.</div>
                      <div className="tzl-vf-kpi-value" style={{ color: '#0284c7' }}>
                        {litrosValidadosTotal.toLocaleString()} L
                      </div>
                    </div>
                    <span style={{ width: '32px', height: '32px', borderRadius: '9px', background: 'rgba(2, 132, 199, 0.14)', color: '#0284c7', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px' }}>
                      <i className="fa-solid fa-fill-drip"></i>
                    </span>
                  </div>
                  <div className="tzl-vf-kpi">
                    <div>
                      <div className="tzl-vf-kpi-label">Estado</div>
                      <div style={{ marginTop: '3px' }}>
                        {completoVal ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '2px 9px', borderRadius: '999px', background: 'rgba(16, 185, 129, 0.15)', border: '1px solid rgba(16, 185, 129, 0.35)', color: '#10b981', fontSize: '11px', fontWeight: 800 }}>
                            <i className="fa-solid fa-circle-check"></i> Completo
                          </span>
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '2px 9px', borderRadius: '999px', background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.35)', color: '#d97706', fontSize: '11px', fontWeight: 800 }}>
                            <i className="fa-regular fa-clock"></i> {Math.max(0, totalFincasVal - validadasCount)} Pend.
                          </span>
                        )}
                      </div>
                    </div>
                    <span style={{ fontSize: '12px', fontWeight: 900, color: completoVal ? '#10b981' : 'var(--vf-muted)', fontVariantNumeric: 'tabular-nums' }}>
                      {progresoPct}%
                    </span>
                  </div>
                </div>

                {/* Barra de Acciones y Filtro */}
                <div className="tzl-vf-toolbar">
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    {!isTicketAuditReadOnly && totalFincasVal > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (validadasCount === totalFincasVal) {
                            setFincasVerificadasIds(new Set());
                          } else {
                            setFincasVerificadasIds(new Set(fincasViajeVerificar.map((f, idx) => Number(f.id || f.fincaId || idx))));
                          }
                        }}
                        style={{
                          height: '36px',
                          padding: '0 14px',
                          fontSize: '12px',
                          fontWeight: 800,
                          borderRadius: '10px',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '8px',
                          background: completoVal ? 'rgba(16, 185, 129, 0.12)' : 'rgba(37, 99, 235, 0.1)',
                          color: completoVal ? '#059669' : '#2563eb',
                          border: completoVal ? '1.5px solid rgba(16, 185, 129, 0.42)' : '1.5px solid rgba(37, 99, 235, 0.35)',
                        }}
                      >
                        <i className={completoVal ? 'fa-solid fa-square-check' : 'fa-regular fa-square'}></i>
                        {completoVal ? 'Deseleccionar Todas' : 'Seleccionar Todas las Fincas'}
                      </button>
                    )}
                  </div>

                  <div className="tzl-vf-search-wrap">
                    <i className="fa-solid fa-magnifying-glass" style={{ position: 'absolute', left: '12px', top: '12px', color: 'var(--vf-muted)', fontSize: '12px', pointerEvents: 'none' }}></i>
                    <input
                      type="text"
                      placeholder="Buscar finca o productor..."
                      value={busquedaFincasValidar}
                      onChange={(e) => setBusquedaFincasValidar(e.target.value)}
                      className="tzl-vf-search-input"
                    />
                    {busquedaFincasValidar && (
                      <button
                        type="button"
                        onClick={() => setBusquedaFincasValidar('')}
                        aria-label="Limpiar búsqueda"
                        style={{
                          position: 'absolute',
                          right: '8px',
                          top: '8px',
                          width: '20px',
                          height: '20px',
                          borderRadius: '6px',
                          border: 'none',
                          background: 'rgba(148, 163, 184, 0.2)',
                          color: 'var(--vf-muted)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '11px',
                        }}
                      >
                        <i className="fa-solid fa-xmark"></i>
                      </button>
                    )}
                  </div>
                </div>

                {/* Alerta global IA si alguna finca tiene discrepancia entre litros registrados y foto del recibo */}
                {fincasConDiscrepancia.length > 0 && (
                  <div
                    style={{
                      background: 'rgba(239, 68, 68, 0.1)',
                      border: '1.5px solid rgba(239, 68, 68, 0.5)',
                      borderRadius: '11px',
                      padding: '9px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      color: '#dc2626',
                      fontSize: '12px',
                      fontWeight: 800,
                      flexShrink: 0,
                    }}
                  >
                    <i className="fa-solid fa-triangle-exclamation" style={{ fontSize: '16px', flexShrink: 0 }}></i>
                    <div>
                      ATENCIÓN: {fincasConDiscrepancia.length} {fincasConDiscrepancia.length === 1 ? 'finca presenta' : 'fincas presentan'} diferencia entre los litros registrados y la foto del recibo. Por favor validar las filas marcadas en rojo.
                    </div>
                  </div>
                )}

                {/* Tabla de Fincas */}
                {cargandoFincasViaje ? (
                  <div style={{ padding: '36px', textAlign: 'center', color: 'var(--vf-muted)', fontSize: '13px', background: 'var(--vf-card)', borderRadius: '14px', border: '1px solid var(--vf-border)' }}>
                    <i className="fa-solid fa-spinner fa-spin" style={{ marginRight: '8px' }}></i> Cargando fincas y comprobantes del ticket...
                  </div>
                ) : fincasViajeVerificar.length === 0 ? (
                  <div style={{ padding: '28px', textAlign: 'center', color: 'var(--vf-muted)', fontSize: '13px', background: 'var(--vf-card)', borderRadius: '14px', border: '1px dashed var(--vf-border-strong)' }}>
                    No hay paradas con leche recolectada en este ticket (las fincas sin litros se omiten de la validación).
                  </div>
                ) : (
                  <div className="tzl-vf-table-wrap">
                    <table className="tzl-vf-table">
                      <thead>
                        <tr style={{ textAlign: 'left' }}>
                          <th style={{ width: '44px', textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              title="Marcar / Desmarcar Todas"
                              disabled={isTicketAuditReadOnly}
                              checked={totalFincasVal > 0 && validadasCount === totalFincasVal}
                              onChange={(e) => {
                                if (isTicketAuditReadOnly) return;
                                if (e.target.checked) {
                                  setFincasVerificadasIds(new Set(fincasViajeVerificar.map((f, idx) => Number(f.id || f.fincaId || idx))));
                                } else {
                                  setFincasVerificadasIds(new Set());
                                }
                              }}
                              style={{ width: '16px', height: '16px', cursor: isTicketAuditReadOnly ? 'default' : 'pointer', accentColor: '#10b981' }}
                            />
                          </th>
                          <th>Finca / Productor</th>
                          <th style={{ textAlign: 'right' }}>Litros Recibo</th>
                          <th style={{ textAlign: 'center' }}>Tipo / Condición</th>
                          <th style={{ textAlign: 'center' }}>Comprobante / Foto</th>
                          <th style={{ textAlign: 'center' }}>Diferir Ciclo</th>
                          <th style={{ textAlign: 'center' }}>Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(() => {
                          const q = busquedaFincasValidar.toLowerCase().trim();
                          const filtradas = fincasViajeVerificar.filter((f) => {
                            if (!q) return true;
                            const nF = (f.fincaNombre || f.nombre || '').toLowerCase();
                            const nP = (f.propietarioNombre || f.propietario || '').toLowerCase();
                            return nF.includes(q) || nP.includes(q);
                          });

                          if (filtradas.length === 0) {
                            return (
                              <tr>
                                <td colSpan={7} style={{ padding: '28px', textAlign: 'center', color: 'var(--vf-muted)', fontSize: '13px' }}>
                                  No se encontraron fincas que coincidan con "{busquedaFincasValidar}".
                                </td>
                              </tr>
                            );
                          }

                          const gruposMap = new Map<
                            string,
                            {
                              key: string;
                              titulo: string;
                              icon: string;
                              color: string;
                              bg: string;
                              border: string;
                              sortOrder: number;
                              items: any[];
                            }
                          >();

                          filtradas.forEach((f) => {
                            const catF = (fincasCatalogo || []).find(
                              (fc: any) => Number(fc.id) === Number(f.fincaId || f.FincaId || f.id)
                            );
                            const esTransp = Number(f.tipoServicioId || catF?.tipoServicioId || 1) === 2;
                            const esAcida = Boolean(f.esAcida);
                            const tipoRaw = String(f.tipoLeche || f.TipoLeche || 'VACA').toUpperCase().trim();
                            const tipoLabel = tipoRaw.includes('BUFAL') ? 'BÚFALA' : tipoRaw;
                            const servLabel = esTransp ? 'TRANSPORTE' : 'RUTA';
                            const key = `${servLabel}|${tipoLabel}|${esAcida ? 'ACIDA' : 'BUENA'}`;

                            if (!gruposMap.has(key)) {
                              const esBufala = tipoLabel.includes('BUFAL');
                              const color = esAcida
                                ? (esTransp ? '#e11d48' : '#dc2626')
                                : esBufala
                                  ? '#0d9488'
                                  : (esTransp ? '#7c3aed' : '#2563eb');
                              const bg = esAcida
                                ? 'rgba(239, 68, 68, 0.09)'
                                : esBufala
                                  ? 'rgba(13, 148, 136, 0.1)'
                                  : (esTransp ? 'rgba(124, 58, 237, 0.09)' : 'rgba(37, 99, 235, 0.09)');
                              const border = esAcida
                                ? 'rgba(239, 68, 68, 0.28)'
                                : esBufala
                                  ? 'rgba(13, 148, 136, 0.3)'
                                  : (esTransp ? 'rgba(124, 58, 237, 0.28)' : 'rgba(37, 99, 235, 0.26)');
                              const icon = esAcida
                                ? 'fa-triangle-exclamation'
                                : (esTransp ? 'fa-truck' : 'fa-route');
                              const sortOrder =
                                (esAcida ? 100 : 0) +
                                (esTransp ? 20 : 0) +
                                (esBufala ? 5 : 0);

                              gruposMap.set(key, {
                                key,
                                titulo: `${servLabel} • ${tipoLabel}${esAcida ? ' — LECHE ÁCIDA' : ' (Leche Buena)'}`,
                                icon,
                                color,
                                bg,
                                border,
                                sortOrder,
                                items: [],
                              });
                            }
                            gruposMap.get(key)!.items.push(f);
                          });

                          return Array.from(gruposMap.values())
                            .sort((a, b) => a.sortOrder - b.sortOrder || a.titulo.localeCompare(b.titulo))
                            .map((grupo) => {
                              const totalGrupoLts = grupo.items.reduce(
                                (acc, f) => acc + Number(f.litros || f.litrosLeche || 0),
                                0
                              );
                              return (
                                <React.Fragment key={grupo.key}>
                                  <tr style={{ background: grupo.bg, borderTop: `1.5px solid ${grupo.border}`, borderBottom: `1.5px solid ${grupo.border}` }}>
                                    <td colSpan={7} style={{ padding: '7px 14px' }}>
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                                        <span style={{ fontSize: '11.5px', fontWeight: 900, color: grupo.color, display: 'inline-flex', alignItems: 'center', gap: '7px', letterSpacing: '0.02em' }}>
                                          <i className={`fa-solid ${grupo.icon}`}></i>
                                          {grupo.titulo}
                                        </span>
                                        <span style={{ fontSize: '11.5px', fontWeight: 800, color: grupo.color, fontVariantNumeric: 'tabular-nums' }}>
                                          {grupo.items.length} {grupo.items.length === 1 ? 'finca' : 'fincas'} • {totalGrupoLts.toLocaleString()} Lts
                                        </span>
                                      </div>
                                    </td>
                                  </tr>
                                  {grupo.items.map((f, idx) => {
                                    const fid = Number(f.id || f.fincaId || idx);
                                    const verificado = fincasVerificadasIds.has(fid);
                                    const foto = f.fotoComprobante || f.fotoReciboUrl;
                                    const lts = Number(f.litros || f.litrosLeche || 0);
                                    const nomFinca = f.fincaNombre || f.nombre || `Finca #${f.fincaId || fid}`;
                                    const prop = f.propietarioNombre || f.propietario || '';
                                    const catF = (fincasCatalogo || []).find((fc: any) => Number(fc.id) === Number(f.fincaId || f.FincaId || f.id));
                                    const esTransp = Number(f.tipoServicioId || catF?.tipoServicioId || 1) === 2;
                                    const ocrEstado = String(f.ocrReciboEstado || f.OcrReciboEstado || '').toUpperCase();
                                    const ocrLitros = f.ocrReciboLitrosDetectados ?? f.OcrReciboLitrosDetectados;
                                    const esDiscrepanciaOcr = ocrEstado === 'DISCREPANCIA';
                                    const esOcrOk = ocrEstado === 'COINCIDE';

                                    return (
                                      <tr
                                        key={fid}
                                        className={`tzl-vf-row ${esDiscrepanciaOcr ? 'is-ocr-error' : verificado ? 'is-checked' : ''}`}
                                        onClick={() => {
                                          if (isTicketAuditReadOnly) return;
                                          setFincasVerificadasIds((prev) => {
                                            const next = new Set(prev);
                                            if (next.has(fid)) next.delete(fid);
                                            else next.add(fid);
                                            return next;
                                          });
                                        }}
                                        style={{ cursor: isTicketAuditReadOnly ? 'default' : 'pointer' }}
                                      >
                                        <td style={{ padding: '10px 12px', textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                                          <input
                                            type="checkbox"
                                            disabled={isTicketAuditReadOnly}
                                            checked={verificado}
                                            onChange={(e) => {
                                              if (isTicketAuditReadOnly) return;
                                              setFincasVerificadasIds((prev) => {
                                                const next = new Set(prev);
                                                if (e.target.checked) next.add(fid);
                                                else next.delete(fid);
                                                return next;
                                              });
                                            }}
                                            style={{ width: '16px', height: '16px', cursor: isTicketAuditReadOnly ? 'default' : 'pointer', accentColor: '#10b981' }}
                                          />
                                        </td>
                                        <td style={{ padding: '10px 12px' }}>
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                                            <span style={{ fontWeight: 800, color: 'var(--vf-text)' }}>{nomFinca}</span>
                                            <span
                                              style={{
                                                fontSize: '9.5px',
                                                fontWeight: 800,
                                                padding: '1px 6px',
                                                borderRadius: '5px',
                                                background: esTransp ? 'rgba(124, 58, 237, 0.14)' : 'rgba(37, 99, 235, 0.12)',
                                                color: esTransp ? '#7c3aed' : '#2563eb',
                                                border: esTransp ? '1px solid rgba(124, 58, 237, 0.3)' : '1px solid rgba(37, 99, 235, 0.25)',
                                              }}
                                            >
                                              {esTransp ? 'TRANSPORTE' : 'RUTA'}
                                            </span>
                                          </div>
                                          {prop && <div style={{ fontSize: '11px', color: 'var(--vf-muted)', marginTop: '1px' }}>{prop}</div>}
                                          {esDiscrepanciaOcr && (
                                            <div
                                              style={{
                                                marginTop: '5px',
                                                padding: '4px 8px',
                                                borderRadius: '6px',
                                                background: 'rgba(239, 68, 68, 0.14)',
                                                border: '1px solid rgba(239, 68, 68, 0.45)',
                                                color: '#dc2626',
                                                fontSize: '10.5px',
                                                fontWeight: 900,
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                              }}
                                            >
                                              <i className="fa-solid fa-triangle-exclamation"></i>
                                              <span>
                                                LITROS Y RECIBO NO COINCIDEN — POR FAVOR VALIDAR
                                                {ocrLitros != null ? ` (Recibo IA: ${Number(ocrLitros).toLocaleString()} L)` : ''}
                                              </span>
                                            </div>
                                          )}
                                          {esOcrOk && (
                                            <div
                                              style={{
                                                marginTop: '3px',
                                                fontSize: '10px',
                                                fontWeight: 800,
                                                color: '#10b981',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '4px',
                                              }}
                                            >
                                              <i className="fa-solid fa-circle-check"></i> Recibo IA verificado
                                            </div>
                                          )}
                                        </td>
                                        <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 900, color: '#0284c7', fontSize: '13.5px', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                          {lts.toLocaleString()} Lts
                                        </td>
                                        <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                                          <span
                                            style={{
                                              fontSize: '11px',
                                              padding: '3px 9px',
                                              borderRadius: '6px',
                                              background: f.esAcida ? 'rgba(239, 68, 68, 0.14)' : 'rgba(100, 116, 139, 0.12)',
                                              color: f.esAcida ? '#dc2626' : 'var(--vf-text-sec)',
                                              fontWeight: 800,
                                              whiteSpace: 'nowrap',
                                            }}
                                          >
                                            {f.tipoLeche || 'VACA'} {f.esAcida ? '(Ácida)' : ''}
                                          </span>
                                          {f.observacion && (
                                            <div title={f.observacion} style={{ fontSize: '10px', color: 'var(--vf-muted)', fontStyle: 'italic', maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: '3px auto 0' }}>
                                              {f.observacion}
                                            </div>
                                          )}
                                        </td>
                                        <td style={{ padding: '10px 12px', textAlign: 'center', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                            {foto ? (
                                              <button
                                                type="button"
                                                onClick={() => setModalVerFotoRecibo(foto)}
                                                title="Ver foto del ticket / recibo"
                                                style={{
                                                  padding: '4px 9px',
                                                  fontSize: '11px',
                                                  fontWeight: 800,
                                                  borderRadius: '7px',
                                                  color: '#059669',
                                                  border: '1px solid rgba(16, 185, 129, 0.42)',
                                                  background: 'rgba(16, 185, 129, 0.1)',
                                                  cursor: 'pointer',
                                                  display: 'inline-flex',
                                                  alignItems: 'center',
                                                  gap: '5px',
                                                }}
                                              >
                                                <i className="fa-solid fa-camera"></i> Ver Foto
                                              </button>
                                            ) : (
                                              <span style={{ color: 'var(--vf-muted)', fontSize: '11px', fontWeight: 500 }}>Sin foto</span>
                                            )}
                                            {hasCalidadLeche && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setExamenLecheDefaults({
                                                    nivelPrueba: 'FINCA',
                                                    controlRutaId: Number(viajeParaRecibir.id),
                                                    rutaRecoleccionId: Number(f.id) || null,
                                                    fincaId: Number(f.fincaId || f.FincaId || f.id),
                                                    fincaNombre: nomFinca,
                                                    choferId: Number(viajeParaRecibir.usuarioId || viajeParaRecibir.choferId || 0) || null,
                                                    camionId: Number(viajeParaRecibir.camionId || 0) || null,
                                                    litrosAsociados: lts,
                                                    fecha: viajeParaRecibir.fecha || hoyStr,
                                                    tipoLeche: f.tipoLeche || 'VACA',
                                                    fincasTicket: fincasViajeVerificar.map((fv: any, idxFv: number) => ({
                                                      fincaId: Number(fv.fincaId || fv.FincaId || fv.id || idxFv),
                                                      nombre: fv.fincaNombre || fv.nombre || `Finca #${fv.fincaId || fv.id || idxFv}`,
                                                      litros: Number(fv.litros || fv.litrosLeche || 0),
                                                      tipoLeche: fv.tipoLeche || 'VACA',
                                                      rutaRecoleccionId: Number(fv.id) || null,
                                                    })),
                                                  });
                                                  setModalExamenLecheOpen(true);
                                                }}
                                                style={{
                                                  padding: '4px 9px',
                                                  fontSize: '11px',
                                                  fontWeight: 800,
                                                  borderRadius: '7px',
                                                  color: '#0891b2',
                                                  border: '1px solid rgba(6, 182, 212, 0.42)',
                                                  background: 'rgba(6, 182, 212, 0.1)',
                                                  cursor: 'pointer',
                                                  display: 'inline-flex',
                                                  alignItems: 'center',
                                                  gap: '5px',
                                                }}
                                                title="Registrar Examen de Leche (Lactoscan S50) para esta finca"
                                              >
                                                <i className="fa-solid fa-flask-vial"></i> Examen
                                              </button>
                                            )}
                                          </div>
                                        </td>
                                        <td style={{ padding: '8px 12px', textAlign: 'center', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                                          {f.esDiferido || Number(f.litrosDiferidos || 0) > 0 ? (
                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                              <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#d97706', background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.35)', padding: '3px 8px', borderRadius: '6px', whiteSpace: 'nowrap' }}>
                                                <i className="fa-solid fa-clock-rotate-left"></i> {Number(f.litrosDiferidos || lts).toLocaleString()} L
                                              </span>
                                              {!isTicketAuditReadOnly && (
                                                <button
                                                  type="button"
                                                  onClick={() => handleRevertirDiferirReceptoria(f)}
                                                  style={{
                                                    fontSize: '10.5px',
                                                    fontWeight: 800,
                                                    color: '#e11d48',
                                                    background: 'rgba(225, 29, 72, 0.1)',
                                                    border: '1px solid rgba(225, 29, 72, 0.32)',
                                                    borderRadius: '6px',
                                                    padding: '3px 7px',
                                                    cursor: 'pointer',
                                                  }}
                                                >
                                                  Revertir
                                                </button>
                                              )}
                                            </div>
                                          ) : isTicketAuditReadOnly ? (
                                            <span style={{ fontSize: '11px', color: 'var(--vf-muted)' }}>—</span>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => handleDiferirFincaReceptoria(f)}
                                              style={{
                                                padding: '4px 10px',
                                                fontSize: '11px',
                                                fontWeight: 800,
                                                borderRadius: '7px',
                                                color: '#d97706',
                                                border: '1px solid rgba(245, 158, 11, 0.42)',
                                                background: 'rgba(245, 158, 11, 0.1)',
                                                cursor: 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                              }}
                                              title="Posponer pago de estos litros para el siguiente ciclo semanal"
                                            >
                                              <i className="fa-solid fa-clock-rotate-left"></i> Diferir
                                            </button>
                                          )}
                                        </td>
                                        <td style={{ padding: '10px 12px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                                          {verificado ? (
                                            <span style={{ fontSize: '11px', fontWeight: 800, color: '#059669', background: 'rgba(16, 185, 129, 0.14)', border: '1px solid rgba(16, 185, 129, 0.3)', padding: '3px 9px', borderRadius: '999px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                              <i className="fa-solid fa-circle-check"></i> Validado
                                            </span>
                                          ) : (
                                            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--vf-muted)', background: 'rgba(148, 163, 184, 0.14)', padding: '3px 9px', borderRadius: '999px' }}>
                                              Pendiente
                                            </span>
                                          )}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </React.Fragment>
                              );
                            });
                        })()}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* PIE DEL MODAL DE VALIDACIÓN */}
              <div className="tzl-vf-footer">
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '12.5px', color: 'var(--vf-text-sec)', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {validadasCount} de {totalFincasVal} fincas validadas
                  </span>
                  {totalFincasVal > 0 && (
                    <div style={{ width: '96px', height: '6px', borderRadius: '999px', background: 'var(--vf-border)', overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${progresoPct}%`,
                          height: '100%',
                          borderRadius: '999px',
                          background: completoVal ? '#10b981' : '#3b82f6',
                          transition: 'width 180ms ease',
                        }}
                      />
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                  {!isTicketAuditReadOnly && (
                    <button
                      type="button"
                      onClick={() => {
                        setModalValidarFincasTicket(false);
                        handleDevolverTicketAlChofer(Number(viajeParaRecibir.id));
                      }}
                      disabled={devolverAlChoferMutation.isPending}
                      style={{
                        height: '40px',
                        padding: '0 14px',
                        fontWeight: 800,
                        fontSize: '12px',
                        background: 'rgba(225, 29, 72, 0.08)',
                        border: '1.5px solid rgba(225, 29, 72, 0.34)',
                        borderRadius: '10px',
                        color: '#e11d48',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                      title="Devolver ticket al chofer para que agregue o modifique fincas"
                    >
                      <i className="fa-solid fa-arrow-rotate-left"></i>
                      {devolverAlChoferMutation.isPending ? 'Devolviendo...' : 'Devolver al Chofer'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setModalValidarFincasTicket(false)}
                    style={{ height: '40px', padding: '0 16px', fontWeight: 700, borderRadius: '10px' }}
                  >
                    {isTicketAuditReadOnly ? 'Cerrar' : 'Cancelar'}
                  </button>
                  {!isTicketAuditReadOnly && (
                    <button
                      type="button"
                      className="tzl-vf-btn-confirm"
                      onClick={confirmarValidacionFincas}
                    >
                      <i className="fa-solid fa-check-double"></i> Confirmar Validación y Continuar a Recepción
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {/* MODAL VERIFICAR Y RECIBIR VIAJE (CON OPCIÓN RECARGAR Y DESPACHAR A COMPAÑÍA) */}
      {modalVerificarViaje && viajeParaRecibir && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.75)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '16px',
          }}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: '20px',
              maxWidth: '1080px',
              width: '100%',
              height: '90vh',
              maxHeight: '820px',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 25px 60px rgba(15, 23, 42, 0.42)',
              border: '1px solid #e2e8f0',
              overflow: 'hidden',
            }}
          >
            {/* ENCABEZADO DEL MODAL FIJO */}
            <div
              style={{
                flexShrink: 0,
                background: 'linear-gradient(135deg, #0369a1 0%, #0284c7 100%)',
                color: '#ffffff',
                padding: '15px 22px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                <div
                  style={{
                    width: '40px',
                    height: '40px',
                    borderRadius: '11px',
                    background: 'rgba(255, 255, 255, 0.18)',
                    border: '1px solid rgba(255, 255, 255, 0.28)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '18px',
                    flexShrink: 0,
                  }}
                >
                  <i className="fa-solid fa-truck-ramp-box"></i>
                </div>
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ margin: 0, fontSize: '16.5px', fontWeight: 900, color: '#ffffff', lineHeight: 1.2 }}>
                    Verificación y Recepción en Planta / Receptoría
                  </h3>
                  <p style={{ margin: '3px 0 0', fontSize: '12px', color: '#e0f2fe', fontWeight: 600 }}>
                    Viaje #{viajeParaRecibir.id} • {formatearFechaTicketModal(viajeParaRecibir, despachoSeleccionado)} • {viajeParaRecibir.camionPlaca || 'Camión Cisterna'} • Conductor: {resolverConductorViaje(viajeParaRecibir)}
                  </p>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 800,
                    padding: '4px 10px',
                    borderRadius: '999px',
                    background: fincasVerificadasIds.size === fincasViajeVerificar.length ? 'rgba(16, 185, 129, 0.25)' : 'rgba(255,255,255,0.16)',
                    border: '1px solid rgba(255,255,255,0.3)',
                    color: '#ffffff',
                  }}
                >
                  <i className="fa-solid fa-check-circle mr-1"></i>
                  {fincasVerificadasIds.size}/{fincasViajeVerificar.length} fincas
                </span>
                <button
                  type="button"
                  onClick={() => setModalVerificarViaje(false)}
                  title="Cerrar"
                  style={{
                    background: 'rgba(255, 255, 255, 0.16)',
                    border: '1px solid rgba(255, 255, 255, 0.25)',
                    color: '#ffffff',
                    width: '34px',
                    height: '34px',
                    borderRadius: '10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '16px',
                    cursor: 'pointer',
                  }}
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>
            </div>

            {/* CUERPO DEL MODAL EN 2 COLUMNAS LIMPIAS */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 bg-slate-50/70">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* COLUMNA IZQUIERDA (7 cols): AUDITORÍA DE FINCAS + CALIDAD/EVIDENCIAS */}
                <div className="lg:col-span-7 flex flex-col gap-4">
                  {/* 1. TABLA DE VERIFICACIÓN DE FINCAS, LITROS Y RECIBOS */}
                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ width: '22px', height: '22px', borderRadius: '6px', background: '#eff6ff', color: '#2563eb', fontSize: '11px', fontWeight: 900, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                          1
                        </span>
                        <div>
                          <span style={{ fontSize: '12.5px', fontWeight: 800, color: '#0f172a', textTransform: 'uppercase' }}>
                            Fincas y Comprobantes ({fincasVerificadasIds.size}/{fincasViajeVerificar.length})
                          </span>
                          <p style={{ margin: 0, fontSize: '11px', color: '#64748b' }}>
                            Audita litros reportados, tipo de leche y recibo de cada parada
                          </p>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setModalVerificarViaje(false);
                            setModalValidarFincasTicket(true);
                          }}
                          className="btn btn-sm"
                          style={{ height: '30px', fontSize: '11px', fontWeight: 700, padding: '0 10px', background: '#f8fafc', border: '1px solid #cbd5e1', color: '#334155', borderRadius: '8px', cursor: 'pointer' }}
                        >
                          <i className="fa-solid fa-expand mr-1"></i> Vista Detallada
                        </button>
                        {fincasViajeVerificar.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (fincasVerificadasIds.size === fincasViajeVerificar.length) {
                                setFincasVerificadasIds(new Set());
                              } else {
                                setFincasVerificadasIds(new Set(fincasViajeVerificar.map((f, idx) => Number(f.id || f.fincaId || idx))));
                              }
                            }}
                            className="btn btn-sm"
                            style={{
                              height: '30px',
                              padding: '0 10px',
                              fontSize: '11px',
                              fontWeight: 700,
                              borderRadius: '8px',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              background: fincasVerificadasIds.size === fincasViajeVerificar.length ? '#f0fdf4' : '#eff6ff',
                              color: fincasVerificadasIds.size === fincasViajeVerificar.length ? '#16a34a' : '#2563eb',
                              border: fincasVerificadasIds.size === fincasViajeVerificar.length ? '1px solid #86efac' : '1px solid #bfdbfe',
                            }}
                          >
                            <i className={fincasVerificadasIds.size === fincasViajeVerificar.length ? "fa-solid fa-square-check" : "fa-regular fa-square"}></i>
                            {fincasVerificadasIds.size === fincasViajeVerificar.length ? 'Quitar Todas' : 'Verificar Todas'}
                          </button>
                        )}
                      </div>
                    </div>

                    {cargandoFincasViaje ? (
                      <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
                        <i className="fa-solid fa-spinner fa-spin" style={{ marginRight: '6px' }}></i> Cargando fincas del ticket...
                      </div>
                    ) : fincasViajeVerificar.length === 0 ? (
                      <div style={{ padding: '16px', textAlign: 'center', color: '#94a3b8', fontSize: '12px', background: '#f8fafc', borderRadius: '8px', border: '1px dashed #cbd5e1' }}>
                        No hay fincas individuales registradas en este ticket.
                      </div>
                    ) : (
                      <div style={{ maxHeight: '280px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '10px', background: '#ffffff' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                          <thead style={{ background: '#f8fafc', position: 'sticky', top: 0, zIndex: 2 }}>
                            <tr style={{ borderBottom: '1px solid #e2e8f0', textAlign: 'left' }}>
                              <th style={{ padding: '8px', width: '34px', textAlign: 'center' }}>
                                <input
                                  type="checkbox"
                                  title="Marcar / Desmarcar Todas"
                                  checked={fincasViajeVerificar.length > 0 && fincasVerificadasIds.size === fincasViajeVerificar.length}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setFincasVerificadasIds(new Set(fincasViajeVerificar.map((f, idx) => Number(f.id || f.fincaId || idx))));
                                    } else {
                                      setFincasVerificadasIds(new Set());
                                    }
                                  }}
                                  style={{ width: '15px', height: '15px', cursor: 'pointer', accentColor: '#2563eb' }}
                                />
                              </th>
                              <th style={{ padding: '8px', fontWeight: 700, color: '#475569' }}>Finca</th>
                              <th style={{ padding: '8px', fontWeight: 700, color: '#475569', textAlign: 'right' }}>Litros</th>
                              <th style={{ padding: '8px', fontWeight: 700, color: '#475569', textAlign: 'center' }}>Tipo Leche</th>
                              <th style={{ padding: '8px', fontWeight: 700, color: '#475569', textAlign: 'center' }}>Recibo / Examen</th>
                            </tr>
                          </thead>
                          <tbody>
                            {fincasViajeVerificar.map((f, idx) => {
                              const fid = Number(f.id || f.fincaId || idx);
                              const verificado = fincasVerificadasIds.has(fid);
                              const foto = f.fotoComprobante || f.fotoReciboUrl;
                              const lts = Number(f.litros || f.litrosLeche || 0);
                              const nomFinca = f.fincaNombre || f.nombre || `Finca #${f.fincaId || fid}`;
                              const prop = f.propietarioNombre || f.propietario || '';
                              const catF = (fincasCatalogo || []).find((fc: any) => Number(fc.id) === Number(f.fincaId || f.FincaId || f.id));
                              const esTransp = Number(f.tipoServicioId || catF?.tipoServicioId || 1) === 2;
                              const tipoStr = String(f.tipoLeche || 'VACA').toUpperCase();
                              const esBuf = hasBufala && tipoStr.includes('BUFAL');

                              return (
                                <tr
                                  key={fid}
                                  onClick={() => {
                                    setFincasVerificadasIds((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(fid)) next.delete(fid);
                                      else next.add(fid);
                                      return next;
                                    });
                                  }}
                                  style={{
                                    borderBottom: '1px solid #f1f5f9',
                                    background: verificado ? '#f0fdf4' : idx % 2 === 0 ? '#ffffff' : '#fafafa',
                                    cursor: 'pointer',
                                  }}
                                >
                                  <td style={{ padding: '8px', textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                                    <input
                                      type="checkbox"
                                      checked={verificado}
                                      onChange={(e) => {
                                        setFincasVerificadasIds((prev) => {
                                          const next = new Set(prev);
                                          if (e.target.checked) next.add(fid);
                                          else next.delete(fid);
                                          return next;
                                        });
                                      }}
                                      style={{ width: '15px', height: '15px', cursor: 'pointer', accentColor: '#16a34a' }}
                                    />
                                  </td>
                                  <td style={{ padding: '8px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                                      <span style={{ fontWeight: 700, color: '#0f172a' }}>{nomFinca}</span>
                                      <span
                                        style={{
                                          fontSize: '9px',
                                          fontWeight: 800,
                                          padding: '1px 5px',
                                          borderRadius: '4px',
                                          background: esTransp ? '#f3e8ff' : '#dbeafe',
                                          color: esTransp ? '#7e22ce' : '#1d4ed8',
                                        }}
                                      >
                                        {esTransp ? 'TRANSP.' : 'RUTA'}
                                      </span>
                                    </div>
                                    {prop && <div style={{ fontSize: '10.5px', color: '#64748b' }}>{prop}</div>}
                                  </td>
                                  <td style={{ padding: '8px', textAlign: 'right', fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap' }}>
                                    {lts.toLocaleString()} L
                                  </td>
                                  <td style={{ padding: '8px', textAlign: 'center' }}>
                                    <span
                                      style={{
                                        fontSize: '10.5px',
                                        padding: '2px 7px',
                                        borderRadius: '999px',
                                        background: f.esAcida ? '#fee2e2' : esBuf ? '#f3e8ff' : '#e0f2fe',
                                        color: f.esAcida ? '#dc2626' : esBuf ? '#7e22ce' : '#0369a1',
                                        fontWeight: 800,
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {f.esAcida ? '🍋 ÁCIDA' : esBuf ? '🐃 BÚFALA' : '🥛 VACA'}
                                    </span>
                                  </td>
                                  <td style={{ padding: '8px', textAlign: 'center', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                                    {foto ? (
                                      <button
                                        type="button"
                                        onClick={() => setModalVerFotoRecibo(foto)}
                                        style={{
                                          padding: '3px 7px',
                                          fontSize: '11px',
                                          fontWeight: 700,
                                          borderRadius: '6px',
                                          color: '#16a34a',
                                          border: '1px solid #86efac',
                                          background: '#f0fdf4',
                                          cursor: 'pointer',
                                        }}
                                      >
                                        <i className="fa-solid fa-camera mr-1"></i> Foto
                                      </button>
                                    ) : (
                                      <span style={{ color: '#94a3b8', fontSize: '10.5px' }}>Sin foto</span>
                                    )}
                                    {hasCalidadLeche && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setExamenLecheDefaults({
                                            nivelPrueba: 'FINCA',
                                            controlRutaId: Number(viajeParaRecibir.id),
                                            rutaRecoleccionId: Number(f.id) || null,
                                            fincaId: Number(f.fincaId || f.FincaId || f.id),
                                            fincaNombre: nomFinca,
                                            choferId: Number(viajeParaRecibir.usuarioId || viajeParaRecibir.choferId || 0) || null,
                                            camionId: Number(viajeParaRecibir.camionId || 0) || null,
                                            litrosAsociados: lts,
                                            fecha: viajeParaRecibir.fecha || hoyStr,
                                            tipoLeche: f.tipoLeche || 'VACA',
                                            fincasTicket: fincasViajeVerificar.map((fv: any, idxFv: number) => ({
                                              fincaId: Number(fv.fincaId || fv.FincaId || fv.id || idxFv),
                                              nombre: fv.fincaNombre || fv.nombre || `Finca #${fv.fincaId || fv.id || idxFv}`,
                                              litros: Number(fv.litros || fv.litrosLeche || 0),
                                              tipoLeche: fv.tipoLeche || 'VACA',
                                              rutaRecoleccionId: Number(fv.id) || null,
                                            })),
                                          });
                                          setModalExamenLecheOpen(true);
                                        }}
                                        style={{
                                          marginLeft: '5px',
                                          padding: '3px 7px',
                                          fontSize: '11px',
                                          fontWeight: 700,
                                          borderRadius: '6px',
                                          color: '#0891b2',
                                          border: '1px solid #67e8f9',
                                          background: '#ecfeff',
                                          cursor: 'pointer',
                                        }}
                                        title="Registrar Examen de Leche (Lactoscan S50)"
                                      >
                                        <i className="fa-solid fa-flask-vial"></i>
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* 2. EXAMEN DE LECHE Y EVIDENCIAS (OPCIONALES) */}
                  {hasCalidadLeche && (
                    <div
                      style={{
                        background: '#ffffff',
                        border: '1px solid #a5f3fc',
                        borderRadius: '14px',
                        padding: '14px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                        <span style={{ fontSize: '12px', fontWeight: 800, color: '#155e75', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <i className="fa-solid fa-flask-vial"></i>
                          Calidad y Evidencias del Ticket (Opcional)
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setExamenLecheDefaults({
                              nivelPrueba: 'TICKET',
                              controlRutaId: Number(viajeParaRecibir.id),
                              choferId: Number(viajeParaRecibir.usuarioId || viajeParaRecibir.choferId || 0) || null,
                              camionId: Number(viajeParaRecibir.camionId || 0) || null,
                              litrosAsociados: Number(litrosRecibidosInput) || Number(viajeParaRecibir.totalLitrosFinca || 0),
                              fecha: viajeParaRecibir.fecha || hoyStr,
                              tipoLeche: tipoLecheRecepcion,
                              fincasTicket: fincasViajeVerificar.map((fv: any, idxFv: number) => ({
                                fincaId: Number(fv.fincaId || fv.FincaId || fv.id || idxFv),
                                nombre: fv.fincaNombre || fv.nombre || `Finca #${fv.fincaId || fv.id || idxFv}`,
                                litros: Number(fv.litros || fv.litrosLeche || 0),
                                tipoLeche: fv.tipoLeche || 'VACA',
                                rutaRecoleccionId: Number(fv.id) || null,
                              })),
                            });
                            setModalExamenLecheOpen(true);
                          }}
                          style={{
                            padding: '5px 10px',
                            borderRadius: '8px',
                            border: 'none',
                            background: '#0891b2',
                            color: '#ffffff',
                            fontSize: '11px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                          }}
                        >
                          <i className="fa-solid fa-vials"></i> Lactoscan / IA
                        </button>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                        <label
                          style={{
                            background: '#f8fafc',
                            padding: '9px 11px',
                            borderRadius: '10px',
                            border: fotoExamenTicket ? '1.5px solid #06b6d4' : '1px dashed #cbd5e1',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                          }}
                        >
                          <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#0e7490' }}>
                            <i className="fa-solid fa-camera mr-1"></i>
                            {fotoExamenTicket ? '✓ Foto Examen lista' : 'Foto Examen Leche'}
                          </div>
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            style={{ display: 'none' }}
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              try {
                                setFotoExamenTicket(await comprimirImagenArchivo(file));
                              } catch {
                                toast.error('No se pudo procesar la foto del examen');
                              }
                            }}
                          />
                          {fotoExamenTicket && (
                            <button
                              type="button"
                              onClick={(ev) => { ev.preventDefault(); setFotoExamenTicket(''); }}
                              style={{ fontSize: '11px', color: '#e11d48', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 800 }}
                            >
                              Quitar
                            </button>
                          )}
                        </label>
                        <label
                          style={{
                            background: '#f8fafc',
                            padding: '9px 11px',
                            borderRadius: '10px',
                            border: fotoReciboTicket ? '1.5px solid #10b981' : '1px dashed #cbd5e1',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                          }}
                        >
                          <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#047857' }}>
                            <i className="fa-solid fa-receipt mr-1"></i>
                            {fotoReciboTicket ? '✓ Foto Recibo lista' : 'Foto Recibo Planta'}
                          </div>
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            style={{ display: 'none' }}
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              try {
                                setFotoReciboTicket(await comprimirImagenArchivo(file));
                              } catch {
                                toast.error('No se pudo procesar la foto del recibo');
                              }
                            }}
                          />
                          {fotoReciboTicket && (
                            <button
                              type="button"
                              onClick={(ev) => { ev.preventDefault(); setFotoReciboTicket(''); }}
                              style={{ fontSize: '11px', color: '#e11d48', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 800 }}
                            >
                              Quitar
                            </button>
                          )}
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                {/* COLUMNA DERECHA (5 cols): CUADRE Y CONFIRMACIÓN POR TIPO DE LECHE + PROCESO */}
                <div className="lg:col-span-5 flex flex-col gap-4">
                  {/* 2. CUADRE Y VALIDACIÓN SEPARADA POR TIPO DE LECHE */}
                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ width: '22px', height: '22px', borderRadius: '6px', background: todosTiposConfirmados ? '#dcfce7' : '#e0f2fe', color: todosTiposConfirmados ? '#15803d' : '#0369a1', fontSize: '11px', fontWeight: 900, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                          2
                        </span>
                        <div>
                          <span style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a', textTransform: 'uppercase' }}>
                            Confirmar Litros por Tipo de Leche *
                          </span>
                          {desgloseCampoTicket.esMixto && (
                            <p style={{ margin: 0, fontSize: '10.5px', color: '#64748b' }}>
                              Carga mixta: confirma cada tipo por separado
                            </p>
                          )}
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 800,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          background: todosTiposConfirmados ? '#dcfce7' : '#fef3c7',
                          color: todosTiposConfirmados ? '#15803d' : '#b45309',
                        }}
                      >
                        {todosTiposConfirmados ? '✓ Validado' : 'Pendiente'}
                      </span>
                    </div>

                    {(() => {
                      const bloques: Array<{
                        key: string;
                        label: string;
                        emoji: string;
                        campo: number;
                        fincas: number;
                        recibido: number;
                        setRecibido: (v: number) => void;
                        confirmado: boolean;
                        setConfirmado: (v: boolean) => void;
                        accent: string;
                        bgCard: string;
                        borderCard: string;
                        badgeBg: string;
                      }> = [];

                      if (desgloseCampoTicket.tieneVaca) {
                        bloques.push({
                          key: 'VACA',
                          label: 'Leche de Vaca',
                          emoji: '🥛',
                          campo: desgloseCampoTicket.campoVaca,
                          fincas: desgloseCampoTicket.fincasVaca,
                          recibido: litrosRecibidosVaca,
                          setRecibido: (v) => setLitrosRecibidosVaca(v),
                          confirmado: confirmadoVaca,
                          setConfirmado: (v) => setConfirmadoVaca(v),
                          accent: '#0369a1',
                          bgCard: confirmadoVaca ? '#f0fdf4' : '#f0f9ff',
                          borderCard: confirmadoVaca ? '#86efac' : '#7dd3fc',
                          badgeBg: '#e0f2fe',
                        });
                      }
                      if (desgloseCampoTicket.tieneBufala) {
                        bloques.push({
                          key: 'BUFALA',
                          label: 'Leche de Búfala',
                          emoji: '🐃',
                          campo: desgloseCampoTicket.campoBufala,
                          fincas: desgloseCampoTicket.fincasBufala,
                          recibido: litrosRecibidosBufala,
                          setRecibido: (v) => setLitrosRecibidosBufala(v),
                          confirmado: confirmadoBufala,
                          setConfirmado: (v) => setConfirmadoBufala(v),
                          accent: '#7e22ce',
                          bgCard: confirmadoBufala ? '#f0fdf4' : '#faf5ff',
                          borderCard: confirmadoBufala ? '#86efac' : '#d8b4fe',
                          badgeBg: '#f3e8ff',
                        });
                      }
                      if (desgloseCampoTicket.tieneAcida) {
                        bloques.push({
                          key: 'ACIDA',
                          label: 'Leche Ácida',
                          emoji: '🍋',
                          campo: desgloseCampoTicket.campoAcida,
                          fincas: desgloseCampoTicket.fincasAcida,
                          recibido: litrosRecibidosAcida,
                          setRecibido: (v) => setLitrosRecibidosAcida(v),
                          confirmado: confirmadoAcida,
                          setConfirmado: (v) => setConfirmadoAcida(v),
                          accent: '#dc2626',
                          bgCard: confirmadoAcida ? '#f0fdf4' : '#fef2f2',
                          borderCard: confirmadoAcida ? '#86efac' : '#fca5a5',
                          badgeBg: '#fee2e2',
                        });
                      }
                      for (const g of desgloseCampoTicket.gruposTransporte) {
                        const confG = Boolean(confirmadoTransporte[g.key]);
                        const recG = Number(litrosRecibidosTransporte[g.key] || 0);
                        bloques.push({
                          key: g.key,
                          label: `Leche Transporte — ${g.companiaNombre}${g.tipoLeche === 'BUFALA' ? ' (Búfala)' : ''}`,
                          emoji: '🚛',
                          campo: g.campo,
                          fincas: g.fincas,
                          recibido: recG,
                          setRecibido: (v) =>
                            setLitrosRecibidosTransporte((prev) => ({ ...prev, [g.key]: v })),
                          confirmado: confG,
                          setConfirmado: (v) =>
                            setConfirmadoTransporte((prev) => ({ ...prev, [g.key]: v })),
                          accent: '#6d28d9',
                          bgCard: confG ? '#f0fdf4' : '#f5f3ff',
                          borderCard: confG ? '#86efac' : '#c4b5fd',
                          badgeBg: '#ede9fe',
                        });
                      }

                      return bloques.map((b) => {
                        const dif = (Number(b.recibido) || 0) - b.campo;
                        const pct = b.campo > 0 ? ((Math.abs(dif) * 100) / b.campo).toFixed(2) : '0.00';
                        return (
                          <div
                            key={b.key}
                            style={{
                              background: b.bgCard,
                              border: `1.5px solid ${b.borderCard}`,
                              borderRadius: '12px',
                              padding: '11px 12px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '8px',
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                              <span style={{ fontSize: '12px', fontWeight: 900, color: b.accent }}>
                                {b.emoji} {b.label}
                                {b.fincas > 0 && (
                                  <span style={{ fontWeight: 700, fontSize: '10.5px', color: '#64748b', marginLeft: '5px' }}>
                                    ({b.fincas} {b.fincas === 1 ? 'finca' : 'fincas'})
                                  </span>
                                )}
                              </span>
                              <span
                                style={{
                                  fontSize: '10.5px',
                                  fontWeight: 800,
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                  background: dif === 0 ? '#dcfce7' : dif < 0 ? '#ffe4e6' : '#e0f2fe',
                                  color: dif === 0 ? '#15803d' : dif < 0 ? '#be123c' : '#0369a1',
                                }}
                              >
                                {dif === 0 ? '✓ Cuadrado (0 L)' : dif < 0 ? `Merma ${dif} L (-${pct}%)` : `+${dif} L (+${pct}%)`}
                              </span>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.25fr', gap: '8px', alignItems: 'center' }}>
                              <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '7px 10px' }}>
                                <span style={{ fontSize: '9.5px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                                  En Campo ({b.key})
                                </span>
                                <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a', marginTop: '1px' }}>
                                  {b.campo.toLocaleString()} <small style={{ fontSize: '10.5px', color: '#64748b' }}>L</small>
                                </div>
                              </div>
                              <div style={{ background: '#ffffff', border: `1.5px solid ${b.borderCard}`, borderRadius: '8px', padding: '5px 8px' }}>
                                <label style={{ display: 'block', fontSize: '9.5px', fontWeight: 800, color: b.accent, textTransform: 'uppercase', marginBottom: '2px' }}>
                                  Recibidos {b.key} *
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  className="form-input"
                                  required
                                  style={{ fontSize: '16px', fontWeight: 900, color: b.accent, height: '30px', width: '100%', background: '#ffffff', border: 'none', padding: '0 4px' }}
                                  value={b.recibido || ''}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value));
                                    b.setRecibido(val);
                                  }}
                                />
                              </div>
                            </div>

                            <label
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '7px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                color: b.confirmado ? '#15803d' : '#334155',
                                cursor: 'pointer',
                                marginTop: '2px',
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={b.confirmado}
                                onChange={(e) => b.setConfirmado(e.target.checked)}
                                style={{ width: '16px', height: '16px', accentColor: '#16a34a', cursor: 'pointer' }}
                              />
                              Confirmo <strong>{Number(b.recibido || 0).toLocaleString()} L</strong> de <strong>{b.label}</strong>
                            </label>
                          </div>
                        );
                      });
                    })()}
                  </div>

                  {/* 3. PROCESO A REALIZAR */}
                  <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ width: '22px', height: '22px', borderRadius: '6px', background: '#f3e8ff', color: '#7e22ce', fontSize: '11px', fontWeight: 900, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                        3
                      </span>
                      <span style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a', textTransform: 'uppercase' }}>
                        Proceso a Realizar
                      </span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                      <div
                        onClick={() => setModoRecepcion('DEJAR_EN_RECEPTORIA')}
                        style={{
                          cursor: 'pointer',
                          borderRadius: '10px',
                          padding: '10px 12px',
                          border: modoRecepcion === 'DEJAR_EN_RECEPTORIA' ? '2px solid #0284c7' : '1px solid #e2e8f0',
                          background: modoRecepcion === 'DEJAR_EN_RECEPTORIA' ? '#eff6ff' : '#ffffff',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                          <span style={{ fontSize: '12px', fontWeight: 800, color: modoRecepcion === 'DEJAR_EN_RECEPTORIA' ? '#0284c7' : '#334155' }}>
                            Descargar a Silos
                          </span>
                          <input
                            type="radio"
                            checked={modoRecepcion === 'DEJAR_EN_RECEPTORIA'}
                            onChange={() => setModoRecepcion('DEJAR_EN_RECEPTORIA')}
                            style={{ accentColor: '#0284c7', width: '15px', height: '15px' }}
                          />
                        </div>
                        <p style={{ margin: 0, fontSize: '10.5px', color: '#64748b', lineHeight: 1.3 }}>
                          Almacena en silos por tipo y cierra el viaje.
                        </p>
                      </div>

                      <div
                        onClick={() => {
                          setModoRecepcion('RECARGAR_Y_DESPACHAR');
                          if (destinosRecarga.length === 1 && destinosRecarga[0].litrosDespachados === 0) {
                            const filasInit: DestinoSalidaRow[] = [];
                            if (desgloseCampoTicket.tieneVaca && litrosRecibidosVaca > 0) {
                              filasInit.push({ id: 'vaca_1', companiaId: 0, litrosDespachados: litrosRecibidosVaca, tipoLeche: 'VACA', numeroGuiaSADA: '', observacion: '' });
                            }
                            if (desgloseCampoTicket.tieneBufala && litrosRecibidosBufala > 0) {
                              filasInit.push({ id: 'bufala_1', companiaId: 0, litrosDespachados: litrosRecibidosBufala, tipoLeche: 'BUFALA', numeroGuiaSADA: '', observacion: '' });
                            }
                            if (desgloseCampoTicket.tieneAcida && litrosRecibidosAcida > 0) {
                              filasInit.push({ id: 'acida_1', companiaId: 0, litrosDespachados: litrosRecibidosAcida, tipoLeche: 'ACIDA', numeroGuiaSADA: '', observacion: '' });
                            }
                            for (const g of desgloseCampoTicket.gruposTransporte) {
                              const recG = Number(litrosRecibidosTransporte[g.key] || 0);
                              if (recG > 0) {
                                filasInit.push({
                                  id: g.key,
                                  companiaId: g.companiaId > 0 ? g.companiaId : 0,
                                  litrosDespachados: recG,
                                  tipoLeche: g.tipoLeche,
                                  numeroGuiaSADA: '',
                                  observacion: `[TRANSPORTE ${g.companiaNombre}]`,
                                });
                              }
                            }
                            if (filasInit.length > 0) setDestinosRecarga(filasInit);
                          }
                        }}
                        style={{
                          cursor: 'pointer',
                          borderRadius: '10px',
                          padding: '10px 12px',
                          border: modoRecepcion === 'RECARGAR_Y_DESPACHAR' ? '2px solid #9333ea' : '1px solid #e2e8f0',
                          background: modoRecepcion === 'RECARGAR_Y_DESPACHAR' ? '#faf5ff' : '#ffffff',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                          <span style={{ fontSize: '12px', fontWeight: 800, color: modoRecepcion === 'RECARGAR_Y_DESPACHAR' ? '#9333ea' : '#334155' }}>
                            Recargar y Despachar
                          </span>
                          <input
                            type="radio"
                            checked={modoRecepcion === 'RECARGAR_Y_DESPACHAR'}
                            onChange={() => setModoRecepcion('RECARGAR_Y_DESPACHAR')}
                            style={{ accentColor: '#9333ea', width: '15px', height: '15px' }}
                          />
                        </div>
                        <p style={{ margin: 0, fontSize: '10.5px', color: '#64748b', lineHeight: 1.3 }}>
                          Continúa a planta con multi-destinos.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* CONTENIDO EXCLUSIVO: RECARGAR Y DESPACHAR (ancho completo cuando se activa) */}
              <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {modoRecepcion === 'RECARGAR_Y_DESPACHAR' && (
                <div
                  style={{
                    background: '#faf5ff',
                    border: '1.5px solid #d8b4fe',
                    borderRadius: '12px',
                    padding: '16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px',
                  }}
                >
                  {/* SECCIÓN 1: RECARGA DESDE SILOS */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', alignItems: 'center' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#6b21a8', marginBottom: '4px' }}>
                        <i className="fa-solid fa-gas-pump" style={{ marginRight: '4px' }}></i>
                        Litros adicionales desde Silos (Recarga)
                      </label>
                      <input
                        type="number"
                        min="0"
                        className="form-input"
                        placeholder="0 (Si solo traslada lo de ruta)"
                        value={recargaSilosInput || ''}
                        onChange={(e) => {
                          const val = Math.max(0, Number(e.target.value));
                          setRecargaSilosInput(val);
                          const total = (Number(litrosRecibidosInput) || 0) + val;
                          if (destinosRecarga.length === 1) {
                            setDestinosRecarga([{ ...destinosRecarga[0], litrosDespachados: total }]);
                          }
                        }}
                        style={{ height: '36px', fontSize: '14px', fontWeight: 700 }}
                      />
                    </div>

                    <div style={{ background: '#ffffff', border: '1px solid #e9d5ff', borderRadius: '8px', padding: '10px 14px' }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#7e22ce', textTransform: 'uppercase' }}>
                        Total Disponible en Cisterna:
                      </span>
                      <div style={{ fontSize: '18px', fontWeight: 900, color: '#6b21a8' }}>
                        {((Number(litrosRecibidosInput) || 0) + (Number(recargaSilosInput) || 0)).toLocaleString()}{' '}
                        <small style={{ fontSize: '11px', color: '#9333ea' }}>Lts para despacho</small>
                      </div>
                    </div>
                  </div>

                  {/* SECCIÓN 2: MULTI-DESTINOS (COMPAÑÍAS / QUESERAS) */}
                  <div style={{ borderTop: '1px solid #e9d5ff', paddingTop: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                      <span style={{ fontSize: '12.5px', fontWeight: 800, color: '#581c87', textTransform: 'uppercase' }}>
                        <i className="fa-solid fa-building-wheat" style={{ marginRight: '6px' }}></i>
                        Destinos del Despacho ({destinosRecarga.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setDestinosRecarga([
                            ...destinosRecarga,
                            {
                              id: String(Date.now()),
                              companiaId: 0,
                              litrosDespachados: 0,
                              tipoLeche: 'VACA',
                              numeroGuiaSADA: '',
                              observacion: '',
                            },
                          ]);
                        }}
                        style={{
                          background: 'linear-gradient(135deg, #10b981, #059669)',
                          border: 'none',
                          color: '#ffffff',
                          fontWeight: 700,
                          fontSize: '11.5px',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '5px 12px',
                          borderRadius: '6px',
                          boxShadow: '0 2px 4px rgba(16, 185, 129, 0.25)',
                        }}
                      >
                        <i className="fa-solid fa-plus"></i> + Añadir Destino
                      </button>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {destinosRecarga.map((dest, idx) => (
                        <div
                          key={dest.id}
                          style={{
                            background: '#ffffff',
                            border: '1.5px solid #e9d5ff',
                            borderRadius: '10px',
                            padding: '12px 14px',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                            <span style={{ fontSize: '11px', fontWeight: 800, color: '#7e22ce', textTransform: 'uppercase', background: '#f3e8ff', padding: '2px 8px', borderRadius: '4px' }}>
                              Destino #{idx + 1}
                            </span>
                            {destinosRecarga.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setDestinosRecarga(destinosRecarga.filter((d) => d.id !== dest.id))}
                                style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: '12px', fontWeight: 700 }}
                              >
                                <i className="fa-solid fa-trash-can"></i> Quitar
                              </button>
                            )}
                          </div>

                          <div className="destino-row-4col">
                            <div>
                              <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                Planta / Compañía *
                              </label>
                              <CompaniaSelect
                                value={dest.companiaId || undefined}
                                onChange={(val) => {
                                  const updated = destinosRecarga.map((d) => (d.id === dest.id ? { ...d, companiaId: val || 0 } : d));
                                  setDestinosRecarga(updated);
                                }}
                                placeholder="-- Seleccionar Planta --"
                              />
                            </div>

                            <div>
                              <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                Litros a Despachar *
                              </label>
                              <input
                                type="number"
                                className="form-input"
                                required
                                placeholder="Litros"
                                value={dest.litrosDespachados || ''}
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  const updated = destinosRecarga.map((d) => (d.id === dest.id ? { ...d, litrosDespachados: val } : d));
                                  setDestinosRecarga(updated);
                                }}
                                style={{ height: '36px', fontSize: '13px', fontWeight: 700 }}
                              />
                            </div>

                            <div>
                              <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                Tipo de Leche
                              </label>
                              <TipoLecheSelect
                                value={dest.tipoLeche}
                                onChange={(val) => {
                                  const updated = destinosRecarga.map((d) => (d.id === dest.id ? { ...d, tipoLeche: val } : d));
                                  setDestinosRecarga(updated);
                                }}
                              />
                            </div>

                            <div>
                              <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                Guía SADA
                              </label>
                              <input
                                type="text"
                                className="form-input"
                                placeholder="N° Guía SADA"
                                value={dest.numeroGuiaSADA}
                                onChange={(e) => {
                                  const updated = destinosRecarga.map((d) => (d.id === dest.id ? { ...d, numeroGuiaSADA: e.target.value } : d));
                                  setDestinosRecarga(updated);
                                }}
                                style={{ height: '36px', fontSize: '12px' }}
                              />
                            </div>
                          </div>

                          <div style={{ marginTop: '8px' }}>
                            <input
                              type="text"
                              className="form-input"
                              placeholder="Observación del destino (opcional)"
                              value={dest.observacion}
                              onChange={(e) => {
                                const updated = destinosRecarga.map((d) => (d.id === dest.id ? { ...d, observacion: e.target.value } : d));
                                setDestinosRecarga(updated);
                              }}
                              style={{ height: '32px', fontSize: '12px' }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* BALANCE DE DESTINOS VS TOTAL CISTERNA */}
                    {(() => {
                      const totalCisterna = (Number(litrosRecibidosInput) || 0) + (Number(recargaSilosInput) || 0);
                      const sumaDest = destinosRecarga.reduce((acc, d) => acc + (Number(d.litrosDespachados) || 0), 0);
                      const difDest = totalCisterna - sumaDest;
                      return (
                        <div
                          style={{
                            marginTop: '10px',
                            padding: '8px 12px',
                            borderRadius: '8px',
                            background: difDest === 0 ? '#ecfdf5' : '#fffbeb',
                            border: `1px solid ${difDest === 0 ? '#a7f3d0' : '#fde68a'}`,
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            fontSize: '12px',
                            fontWeight: 700,
                          }}
                        >
                          <span style={{ color: difDest === 0 ? '#065f46' : '#92400e' }}>
                            {difDest === 0 ? (
                              <>
                                <i className="fa-solid fa-circle-check" style={{ marginRight: '6px' }}></i>
                                Cuadre exacto: {sumaDest.toLocaleString()} Lts asignados a los destinos
                              </>
                            ) : (
                              <>
                                <i className="fa-solid fa-triangle-exclamation" style={{ marginRight: '6px' }}></i>
                                Asignados {sumaDest.toLocaleString()} Lts de {totalCisterna.toLocaleString()} Lts en cisterna (Dif: {difDest > 0 ? `+${difDest}` : difDest} Lts)
                              </>
                            )}
                          </span>
                          <span style={{ color: '#6b21a8' }}>Total Cisterna: {totalCisterna.toLocaleString()} Lts</span>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* OBSERVACIÓN GENERAL */}
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                  Observaciones Generales de la Recepción:
                </label>
                <textarea
                  className="form-input"
                  rows={2}
                  placeholder="Detalles sobre temperatura, acidez, condiciones de la leche, etc."
                  value={obsRecepcionInput}
                  onChange={(e) => setObsRecepcionInput(e.target.value)}
                  style={{ fontSize: '12.5px', resize: 'vertical', width: '100%' }}
                />
              </div>
              </div>
            </div>

            {/* BOTONES DEL MODAL */}
            <div
              style={{
                flexShrink: 0,
                padding: '14px 22px',
                background: '#ffffff',
                borderTop: '1px solid #e2e8f0',
                display: 'flex',
                justifyContent: 'space-between',
                gap: '10px',
                alignItems: 'center',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '11.5px', fontWeight: 700, flexWrap: 'wrap' }}>
                <span style={{ color: fincasVerificadasIds.size === fincasViajeVerificar.length ? '#16a34a' : '#d97706' }}>
                  {fincasVerificadasIds.size === fincasViajeVerificar.length ? '✓' : '○'} Fincas ({fincasVerificadasIds.size}/{fincasViajeVerificar.length})
                </span>
                {desgloseCampoTicket.tieneVaca && (
                  <span style={{ color: confirmadoVaca && Number(litrosRecibidosVaca) > 0 ? '#16a34a' : '#dc2626' }}>
                    {confirmadoVaca && Number(litrosRecibidosVaca) > 0 ? '✓' : '○'} 🥛 Vaca: {Number(litrosRecibidosVaca || 0).toLocaleString()} L
                  </span>
                )}
                {desgloseCampoTicket.tieneBufala && (
                  <span style={{ color: confirmadoBufala && Number(litrosRecibidosBufala) > 0 ? '#16a34a' : '#dc2626' }}>
                    {confirmadoBufala && Number(litrosRecibidosBufala) > 0 ? '✓' : '○'} 🐃 Búfala: {Number(litrosRecibidosBufala || 0).toLocaleString()} L
                  </span>
                )}
                {desgloseCampoTicket.tieneAcida && (
                  <span style={{ color: confirmadoAcida && Number(litrosRecibidosAcida) > 0 ? '#16a34a' : '#dc2626' }}>
                    {confirmadoAcida && Number(litrosRecibidosAcida) > 0 ? '✓' : '○'} 🍋 Ácida: {Number(litrosRecibidosAcida || 0).toLocaleString()} L
                  </span>
                )}
                {desgloseCampoTicket.gruposTransporte.map((g) => {
                  const okG = Boolean(confirmadoTransporte[g.key]) && Number(litrosRecibidosTransporte[g.key] || 0) > 0;
                  return (
                    <span key={g.key} style={{ color: okG ? '#16a34a' : '#dc2626' }}>
                      {okG ? '✓' : '○'} 🚛 {g.companiaNombre}: {Number(litrosRecibidosTransporte[g.key] || 0).toLocaleString()} L
                    </span>
                  );
                })}
              </div>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setModalVerificarViaje(false)}
                style={{ height: '38px', padding: '0 16px', fontWeight: 700, borderRadius: '10px' }}
              >
                Cancelar
              </button>

              <button
                type="button"
                className="btn btn-primary"
                disabled={recibirViajeMutation.isPending || totalLitrosRecibidosPorTipo <= 0 || !todosTiposConfirmados}
                onClick={() => recibirViajeMutation.mutate()}
                style={{
                  height: '38px',
                  padding: '0 20px',
                  fontWeight: 800,
                  fontSize: '13px',
                  background: modoRecepcion === 'RECARGAR_Y_DESPACHAR' ? 'linear-gradient(135deg, #9333ea, #7e22ce)' : 'linear-gradient(135deg, #0284c7, #0369a1)',
                  border: 'none',
                  borderRadius: '10px',
                  boxShadow: modoRecepcion === 'RECARGAR_Y_DESPACHAR' ? '0 4px 12px rgba(147, 51, 234, 0.3)' : '0 4px 12px rgba(2, 132, 199, 0.3)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  color: '#ffffff',
                  cursor: recibirViajeMutation.isPending || Number(litrosRecibidosInput) <= 0 || !tipoLecheRecepcionValidado ? 'not-allowed' : 'pointer',
                  opacity: recibirViajeMutation.isPending || Number(litrosRecibidosInput) <= 0 || !tipoLecheRecepcionValidado ? 0.55 : 1,
                }}
              >
                {recibirViajeMutation.isPending ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i> Procesando...
                  </>
                ) : modoRecepcion === 'RECARGAR_Y_DESPACHAR' ? (
                  <>
                    <i className="fa-solid fa-paper-plane"></i> Confirmar Recarga y Despacho
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-arrow-down-to-bracket"></i> Confirmar Descarga en Silos
                  </>
                )}
              </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL WEB: NUEVA ENTRADA POR TERCERO (CONDUCTOR OTROS / CAMIÓN OTROS) */}
      {modalEntradaTercero && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(4px)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '18px',
              width: '100%',
              maxWidth: '500px',
              overflow: 'hidden',
              boxShadow: '0 20px 45px rgba(0, 0, 0, 0.3)',
            }}
          >
            <div
              style={{
                background: 'linear-gradient(135deg, #3730a3 0%, #1e1b4b 100%)',
                padding: '16px 20px',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: '#ffffff' }}>
                  {editandoEntradaTerceroId
                    ? `✏️ Editar Entrada por Tercero #${editandoEntradaTerceroId}`
                    : '🚚 Nueva Entrada de Leche por Tercero'}
                </h3>
                <p style={{ margin: '2px 0 0 0', fontSize: '11.5px', color: '#c7d2fe' }}>
                  Queda pendiente por confirmar en Silos (puedes editar antes de finalizar)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalEntradaTercero(false)}
                style={{ background: 'none', border: 'none', color: '#ffffff', fontSize: '18px', cursor: 'pointer' }}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const lts = Number(formEntradaTercero.litros);
                if (!lts || lts <= 0) {
                  toast.error('Ingresa los litros recibidos');
                  return;
                }
                if (!formEntradaTercero.crearFincaNueva && !formEntradaTercero.fincaId) {
                  toast.error('Selecciona una finca o activa "+ Crear finca nueva"');
                  return;
                }
                if (formEntradaTercero.crearFincaNueva && !formEntradaTercero.nuevaFincaNombre.trim()) {
                  toast.error('Ingresa el nombre de la nueva finca');
                  return;
                }
                crearEntradaTerceroMutation.mutate();
              }}
              style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '12px' }}
            >
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                  Fecha de Entrada *
                </label>
                <input
                  type="date"
                  required
                  value={formEntradaTercero.fecha}
                  onChange={(e) => setFormEntradaTercero({ ...formEntradaTercero, fecha: e.target.value })}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '13px' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#475569', marginBottom: '4px' }}>
                    Conductor (Fijo)
                  </label>
                  <input
                    type="text"
                    readOnly
                    value="OTROS"
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '10px', border: '1.5px solid #e2e8f0', background: '#f1f5f9', fontWeight: 800, color: '#334155', fontSize: '12.5px' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#475569', marginBottom: '4px' }}>
                    Camión (Fijo)
                  </label>
                  <input
                    type="text"
                    readOnly
                    value="OTROS"
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '10px', border: '1.5px solid #e2e8f0', background: '#f1f5f9', fontWeight: 800, color: '#334155', fontSize: '12.5px' }}
                  />
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 800, color: '#334155' }}>
                    Finca / Proveedor Tercero *
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setFormEntradaTercero({
                        ...formEntradaTercero,
                        crearFincaNueva: !formEntradaTercero.crearFincaNueva,
                        fincaId: 0,
                      })
                    }
                    style={{
                      background: formEntradaTercero.crearFincaNueva ? '#fee2e2' : '#e0e7ff',
                      color: formEntradaTercero.crearFincaNueva ? '#b91c1c' : '#3730a3',
                      border: 'none',
                      borderRadius: '8px',
                      padding: '3px 9px',
                      fontSize: '11px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {formEntradaTercero.crearFincaNueva ? '← Elegir existente' : '+ Crear finca nueva'}
                  </button>
                </div>

                {!formEntradaTercero.crearFincaNueva ? (
                  <SearchableSelect
                    options={(fincasActivasTercero || []).map((f: any) => ({
                      value: f.id,
                      label: f.nombre,
                      subLabel: f.propietario ? `Propietario: ${f.propietario}` : undefined,
                    }))}
                    value={formEntradaTercero.fincaId || ''}
                    onChange={(val) => setFormEntradaTercero({ ...formEntradaTercero, fincaId: Number(val) || 0 })}
                    placeholder="-- Seleccionar o buscar finca --"
                    searchPlaceholder="Buscar finca o propietario..."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px', background: '#f8fafc', borderRadius: '10px', border: '1px solid #cbd5e1' }}>
                    <input
                      type="text"
                      required
                      placeholder="Nombre de la nueva finca *"
                      value={formEntradaTercero.nuevaFincaNombre}
                      onChange={(e) => setFormEntradaTercero({ ...formEntradaTercero, nuevaFincaNombre: e.target.value })}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '13px' }}
                    />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                      <input
                        type="text"
                        placeholder="Propietario (opcional)"
                        value={formEntradaTercero.nuevaFincaPropietario}
                        onChange={(e) => setFormEntradaTercero({ ...formEntradaTercero, nuevaFincaPropietario: e.target.value })}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '12.5px' }}
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="Precio/L USD (opcional)"
                        value={formEntradaTercero.nuevaFincaPrecioLitro}
                        onChange={(e) => setFormEntradaTercero({ ...formEntradaTercero, nuevaFincaPrecioLitro: e.target.value })}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '12.5px' }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {hasBufala && (
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    Tipo de Leche *
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    {['VACA', 'BUFALA'].map((tipo) => {
                      const active = formEntradaTercero.tipoLeche === tipo;
                      return (
                        <button
                          key={tipo}
                          type="button"
                          onClick={() => setFormEntradaTercero({ ...formEntradaTercero, tipoLeche: tipo })}
                          style={{
                            padding: '9px',
                            borderRadius: '10px',
                            border: active ? '2px solid #4f46e5' : '1.5px solid #cbd5e1',
                            background: active ? '#eef2ff' : '#ffffff',
                            color: active ? '#3730a3' : '#475569',
                            fontWeight: 800,
                            fontSize: '13px',
                            cursor: 'pointer',
                          }}
                        >
                          {tipo === 'BUFALA' ? '🐃 BÚFALA' : '🥛 VACA'}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                  Litros Recibidos *
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  placeholder="Ej: 450"
                  value={formEntradaTercero.litros}
                  onChange={(e) => setFormEntradaTercero({ ...formEntradaTercero, litros: e.target.value })}
                  style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '15px', fontWeight: 800 }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                  Observación (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ej: Traído en camioneta particular..."
                  value={formEntradaTercero.observacion}
                  onChange={(e) => setFormEntradaTercero({ ...formEntradaTercero, observacion: e.target.value })}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '13px' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  onClick={() => setModalEntradaTercero(false)}
                  style={{ padding: '10px 18px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#f8fafc', color: '#475569', fontWeight: 700, cursor: 'pointer' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={crearEntradaTerceroMutation.isPending}
                  style={{
                    padding: '10px 20px',
                    borderRadius: '10px',
                    border: 'none',
                    background: 'linear-gradient(135deg, #4f46e5, #3730a3)',
                    color: '#ffffff',
                    fontWeight: 800,
                    fontSize: '13px',
                    cursor: 'pointer',
                    boxShadow: '0 4px 12px rgba(79, 70, 229, 0.3)',
                  }}
                >
                  {crearEntradaTerceroMutation.isPending
                    ? 'Guardando...'
                    : editandoEntradaTerceroId
                      ? 'Guardar Cambios'
                      : 'Crear Ticket de Entrada'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {hasCalidadLeche && (
        <ExamenLecheModal
          isOpen={modalExamenLecheOpen}
          onClose={() => setModalExamenLecheOpen(false)}
          defaults={examenLecheDefaults}
          bloquearContexto={false}
          onSaved={() => {
            queryClient.invalidateQueries({ queryKey: ['examenes-leche'] });
          }}
        />
      )}
    </section>
  );
};
