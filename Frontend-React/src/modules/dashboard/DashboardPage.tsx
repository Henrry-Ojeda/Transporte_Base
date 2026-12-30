import { getHoyLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useMemo, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { catalogosApi } from '@/api/catalogos.api';
import { esReceptoriaPrincipal } from '@/utils/procesoViaje';
import { finanzasApi } from '@/api/finanzas.api';
import { sistemaApi } from '@/api/sistema.api';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import { useEmpresaNombreCorto } from '@/hooks/useEmpresaNombreCorto';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Line, Bar, Doughnut } from 'react-chartjs-2';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

interface RutaItem {
  id?: number;
  fincaId?: number;
  fincaNombre?: string;
  litros?: number;
  litrosLeche?: number;
  tipoServicio?: string | number; // 1 = RUTA, 2 = TRANSPORTE
  servicio?: string;
  conductorId?: number;
  conductorNombre?: string;
  esAcida?: boolean;
}

interface EntregaItem {
  id?: number;
  plantaId?: number;
  plantaNombre?: string;
  litros?: number;
  litrosEntregados?: number;
  tipoServicio?: string | number;
  servicio?: string;
  conductorId?: number;
}

interface DespachoItem {
  id?: number;
  companiaId?: number;
  companiaNombre?: string;
  nombreCompania?: string;
  tipoServicioId?: number;
  litrosDespachados?: number;
  litrosRecibidosCompania?: number;
  litrosConfirmados?: number;
  litros?: number;
  fecha?: string;
  estado?: string;
}

const formatearFechaCorta = (f?: string) => {
  if (!f) return '';
  const clean = f.split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return clean;
};

export const DashboardPage: React.FC = () => {
  const { canCreate: canCreateRutas } = useModulePermissions('RUTAS');
  const { nombreCortoUpper, labelEntradasPropia, labelEntradasTerceros, labelServicioPropio, labelServicioTerceros } = useEmpresaNombreCorto();
  const hoyStr = getHoyLocalYMD();

  const [modoDashboard, setModoDashboard] = useState<'dia' | 'semana'>('dia');
  const navigate = useNavigate();
  const [vistaTab, setVistaTab] = useState<'resumen' | 'graficos'>('resumen');
  const [filtroServicio, setFiltroServicio] = useState<'todos' | 'ruta' | 'transporte'>('todos');
  const [fechaFiltro, setFechaFiltro] = useState<string>(hoyStr);
  const [cicloSeleccionado, setCicloSeleccionado] = useState<number | undefined>(undefined);
  const [cantSemanasTendencia, setCantSemanasTendencia] = useState<number>(8);

  // Semanas para el selector
  const { data: ciclos = [] } = useQuery({
    queryKey: ['dashboard-ciclos'],
    queryFn: () => finanzasApi.getCiclos(),
    staleTime: 1000 * 60 * 15,
  });

  // Selección automática por defecto de la semana operativa ACTIVA más vieja
  useEffect(() => {
    if (ciclos.length > 0 && !cicloSeleccionado) {
      const activas = ciclos.filter((c: any) => {
        const est = String(c.estado || c.Estado || '').toUpperCase();
        return est === 'ABIERTO' || est === '1' || c.activo === true;
      });

      if (activas.length > 0) {
        // Ordenar de la más vieja a la más nueva (la más antigua activa primero)
        const masViejaActiva = [...activas].sort((a: any, b: any) => {
          const tA = new Date(a.fechaInicio || a.FechaInicio || 0).getTime();
          const tB = new Date(b.fechaInicio || b.FechaInicio || 0).getTime();
          return tA - tB || (a.id ?? 0) - (b.id ?? 0);
        })[0];
        setCicloSeleccionado(masViejaActiva.id);
      } else {
        setCicloSeleccionado(ciclos[0]?.id);
      }
    }
  }, [ciclos, cicloSeleccionado]);

  // Lista de ciclos ordenada: semanas activas primero (la más vieja arriba), luego cerradas
  const ciclosOrdenados = useMemo(() => {
    const activas = ciclos.filter((c: any) => String(c.estado || c.Estado || '').toUpperCase() === 'ABIERTO');
    const cerradas = ciclos.filter((c: any) => String(c.estado || c.Estado || '').toUpperCase() !== 'ABIERTO');

    const activasOrd = [...activas].sort((a: any, b: any) => {
      const tA = new Date(a.fechaInicio || a.FechaInicio || 0).getTime();
      const tB = new Date(b.fechaInicio || b.FechaInicio || 0).getTime();
      return tA - tB || (a.id ?? 0) - (b.id ?? 0);
    });

    const cerradasOrd = [...cerradas].sort((a: any, b: any) => {
      const tA = new Date(a.fechaInicio || a.FechaInicio || 0).getTime();
      const tB = new Date(b.fechaInicio || b.FechaInicio || 0).getTime();
      return tB - tA || (b.id ?? 0) - (a.id ?? 0);
    });

    return [...activasOrd, ...cerradasOrd];
  }, [ciclos]);

  // Query de Métricas Históricas Avanzadas (solo se consulta al abrir la pestaña Gráficos Analíticos)
  const { data: dashboardAvanzado } = useQuery({
    queryKey: ['dashboard-avanzado', cantSemanasTendencia],
    queryFn: () => sistemaApi.getDashboardAvanzado(cantSemanasTendencia),
    enabled: vistaTab === 'graficos',
    staleTime: 1000 * 60 * 5,
  });

  // Visibilidad de las 4 secciones de métricas configurada en TB_DASHBOARD_WIDGETS
  const { data: widgetsVisibles = [] } = useQuery<any[]>({
    queryKey: ['dashboard-widgets-visibles'],
    queryFn: () => sistemaApi.getWidgetsDashboard(false),
    staleTime: 1000 * 60 * 2,
  });

  const puedeVerSeccion = (codigo: string): boolean => {
    if (!widgetsVisibles || widgetsVisibles.length === 0) return true;
    const seccion = widgetsVisibles.find((w) => String(w.codigo || '').toUpperCase() === codigo);
    if (!seccion) {
      const tieneSecciones = widgetsVisibles.some((w) => String(w.tipoWidget || '').toUpperCase() === 'SECCION_METRICAS');
      return !tieneSecciones;
    }
    return seccion.activo !== false;
  };

  const { data: empresaConfig } = useQuery({
    queryKey: ['empresa-config'],
    queryFn: () => catalogosApi.getEmpresaConfig(),
    staleTime: 1000 * 60 * 5,
  });

  const toleranciaMermaPct =
    Number((empresaConfig as any)?.toleranciaMermaPct) > 0
      ? Number((empresaConfig as any).toleranciaMermaPct)
      : 1.5;

  const { data: companiasCache = [] } = useQuery<any[]>({
    queryKey: ['dashboard-companias-activas'],
    queryFn: () => catalogosApi.getCompanias(true).catch(() => []),
    staleTime: 1000 * 60 * 10,
  });

  // Query principal del Dashboard (4 consultas en paralelo; compañías cacheadas 10 min)
  const { data: dashboardData, isLoading, refetch } = useQuery({
    queryKey: ['dashboard-data', modoDashboard, fechaFiltro, cicloSeleccionado],
    queryFn: async () => {
      let queryParams = '';
      if (modoDashboard === 'semana' && cicloSeleccionado) {
        queryParams = `cicloId=${cicloSeleccionado}`;
        const cObj = ciclos.find((c: any) => c.id === cicloSeleccionado);
        if (cObj?.fechaInicio && cObj?.fechaFin) {
          const fIni = cObj.fechaInicio.split('T')[0];
          const fFin = cObj.fechaFin.split('T')[0];
          queryParams += `&fechaInicio=${fIni}&fechaFin=${fFin}`;
        }
      } else {
        queryParams = `fecha=${fechaFiltro}`;
      }

      const [resRutas, resEntregas, resDespachos, resBalance] = await Promise.all([
        apiClient.get<RutaItem[]>(`/rutas/hoy?${queryParams}`).catch(() => ({ data: [] })),
        apiClient.get<EntregaItem[]>(`/receptoria/hoy?${queryParams}`).catch(() => ({ data: [] })),
        apiClient.get<DespachoItem[]>(`/controlcompanias?${queryParams}`).catch(() => ({ data: [] })),
        apiClient.get<any>(`/receptoria/balance-volumetrico?${queryParams}`).catch(() => ({ data: null })),
      ]);

      return {
        rutas: Array.isArray(resRutas.data) ? resRutas.data : [],
        entregas: Array.isArray(resEntregas.data) ? resEntregas.data : [],
        despachos: Array.isArray(resDespachos.data) ? resDespachos.data : [],
        balance: resBalance.data,
        companias: companiasCache,
      };
    },
    staleTime: 1000 * 60 * 3,
  });

  const rutas = dashboardData?.rutas || [];
  const entregas = dashboardData?.entregas || [];
  const despachos = dashboardData?.despachos || [];

  // Cálculos de RUTA vs TRANSPORTE (Recolección = todo lo recogido; Confirmaciones/Entregas/Despachos/Mermas = solo CONFIRMADOS)
  const esServicioTransporteBase = (item: any) => {
    const val = item?.tipoServicioId ?? item?.TipoServicioId ?? item?.tipoServicio ?? item?.servicio;
    return val === 2 || String(val) === '2' || String(val || '').toUpperCase().includes('TRANSPORTE');
  };

  const esTicketRutaConfirmado = (r: any) => {
    const proc = Number(r?.procesoTicketId ?? r?.ProcesoTicketId ?? r?.procesoActualId ?? 0);
    const est = String(r?.estadoTicket ?? r?.EstadoTicket ?? r?.estadoViaje ?? r?.EstadoViaje ?? '').toUpperCase().trim();
    if (proc === 4 || ['FINALIZADO', 'CUADRADO', 'CERRADO'].includes(est)) return true;
    // Recolección histórica directa sin ticket (ControlRutaId nulo) se considera confirmada
    if (!r?.controlRutaId && !r?.ControlRutaId) return true;
    return false;
  };

  const esDespachoConfirmado = (d: any) => {
    const est = String(d?.estado ?? d?.Estado ?? '').toUpperCase().trim();
    return ['FINALIZADO', 'DESPACHO', 'ENTREGADO', 'CUADRADO', 'CERRADO'].includes(est);
  };

  // Mapa por ticket (ControlRutaId) con litros recolectados por servicio (1 = RUTA, 2 = TRANSPORTE)
  // Permite repartir con exactitud tickets mixtos (RECEPTORIA_Y_COMPANIA o fincas de ambos servicios en el mismo camión)
  const ticketLitrosServicioMap = useMemo(() => {
    const map = new Map<number, { ruta: number; transp: number }>();
    rutas.forEach((r: any) => {
      const tid = Number(r?.controlRutaId ?? r?.ControlRutaId ?? 0);
      if (!tid) return;
      const cur = map.get(tid) || { ruta: 0, transp: 0 };
      const lts = Number(r.litros || r.litrosLeche || 0);
      if (esServicioTransporteBase(r)) cur.transp += lts;
      else cur.ruta += lts;
      map.set(tid, cur);
    });
    return map;
  }, [rutas]);

  const metricas = useMemo(() => {
    const bal = dashboardData?.balance;

    // Fuente única del servidor (BalanceVolumetricoRepository.ConstruirResumenServiciosAsync — Piernas Explícitas)
    const rs = bal?.resumenServicios;
    if (rs && rs.servicioPropio && rs.transporteTerceros) {
      const sp = rs.servicioPropio;
      const tt = rs.transporteTerceros;
      const stockInicialSilos = Number(bal.stockInicialTanque ?? 0);
      const stockActualSilos = Number(bal.stockActualTanque ?? 0);
      const ajusteFinalSiloLitros = Number(bal.ajusteFinalSiloLitros ?? 0);

      const diffRutaLitros = Number(sp.diferenciaLitros ?? 0);
      const diffTranspLitros = Number(tt.diferenciaLitros ?? 0);
      const diffGlobalLitros = -Number(bal.totalMermaConsolidada ?? 0);
      const totalDesp = Number(rs.totalDespachadoPlantas ?? 0);
      const totalRec = Number(rs.totalRecibidoPlantas ?? 0);
      const variacionQueseras = Number(rs.variacionPlantas ?? (totalRec - totalDesp));

      return {
        ltsRutaFincas: Number(sp.litrosFincas ?? 0),
        ltsRutaConfirmadaFincas: Number(sp.litrosConfirmados ?? 0),
        ltsRutaPendienteFincas: Number(sp.litrosPendientes ?? 0),
        fincasRutaCount: Number(sp.fincasCount ?? 0),
        ltsRutaReceptoria: Number(sp.entradasSilos ?? 0),
        ltsRutaDirecta: Number(sp.entregasDirectas ?? 0),
        descargasRutaCount: Number(sp.descargasSilosCount ?? 0),
        ltsRutaDespachada: Number(sp.despachadoRecibidoTotal ?? 0),
        despachosRutaCount: Number(sp.despachosCount ?? 0),
        queserasRutaCount: Number(sp.queserasCount ?? 0),
        diffRutaLitros,
        mermaRutaLitros: Math.abs(diffRutaLitros),
        mermaRutaPct: Number(sp.mermaPct ?? 0),
        esSobranteRuta: diffRutaLitros > 0,
        ltsRutaEnTanque: stockActualSilos,
        stockInicialSilos,

        ltsTranspFincas: Number(tt.litrosFincas ?? 0),
        ltsTranspConfirmadaFincas: Number(tt.litrosConfirmados ?? 0),
        ltsTranspPendienteFincas: Number(tt.litrosPendientes ?? 0),
        fincasTranspCount: Number(tt.fincasCount ?? 0),
        ltsTranspReceptoria: Number(tt.entregasDirectas ?? 0),
        ltsTranspDirecta: Number(tt.entregasDirectas ?? 0),
        ltsTranspEnSilos: Number(tt.entradasSilos ?? 0),
        ltsTranspTotalEntregadoPlanta: Number(tt.despachadoRecibidoTotal ?? 0),
        plantasTranspCount: Number(tt.plantasDirectasCount ?? 0),
        ltsTranspDespachada: Number(tt.despachadoRecibidoTotal ?? 0),
        despachosTranspCount: Number(tt.despachosCount ?? 0),
        diffTranspLitros,
        esSobranteTransp: diffTranspLitros > 0,
        mermaTranspLitros: Math.abs(diffTranspLitros),
        mermaTranspPct: Number(tt.mermaPct ?? 0),
        ltsTranspEnTanque: Number(tt.entradasSilos ?? 0),

        ltsTotalLitrosGlobal: Number(sp.litrosFincas ?? 0) + Number(tt.litrosFincas ?? 0),
        ltsTotalConfirmadoGlobal: Number(sp.litrosConfirmados ?? 0) + Number(tt.litrosConfirmados ?? 0),
        ltsTotalPendienteGlobal: Number(sp.litrosPendientes ?? 0) + Number(tt.litrosPendientes ?? 0),
        totalFincasGlobal: Number(sp.fincasCount ?? 0) + Number(tt.fincasCount ?? 0),
        ltsTotalReceptoriaGlobal: Number(bal.totalEntradasTanque ?? (Number(sp.entradasSilos ?? 0) + Number(tt.entradasSilos ?? 0))),
        ltsTotalDirectaGlobal: Number(sp.entregasDirectas ?? 0) + Number(tt.entregasDirectas ?? 0),
        totalPlantasGlobal: Number(bal.proceso1_FincaReceptoria?.cantidadMovimientos ?? 0) + Number(bal.proceso2_FincaReceptoriaCompania?.cantidadMovimientos ?? 0),
        ltsTotalDespachado: totalRec,
        totalDespachosGlobalCount: Number(rs.despachosConfirmadosCount ?? 0),
        despachosEnViaCount: Number(rs.despachosEnViaCount ?? 0),
        despachosEnViaLitros: Number(rs.despachosEnViaLitros ?? 0),
        ltsTotalEnTanqueGlobal: stockActualSilos,
        ajusteFinalSiloLitros,
        diffGlobalLitros,
        mermaGlobalLitros: Math.abs(diffGlobalLitros),
        mermaGlobalPct: Number(bal.porcentajeMermaConsolidada ?? 0),
        esSobranteGlobal: diffGlobalLitros > 0,

        totalDespachadoQueserasConfirmado: totalDesp,
        totalRecibidoQueseras: totalRec,
        ltsSalidasSilosDespachado: Number(rs.salidasSilosDespachado ?? 0),
        ltsSalidasSilosRecibido: Number(rs.salidasSilosRecibido ?? 0),
        variacionQueseras,
        variacionPct: totalDesp > 0 ? (Math.abs(variacionQueseras) / totalDesp) * 100 : 0,
        despachosExternosCount: Number(rs.despachosConfirmadosCount ?? 0),
        queserasExternasCount: Number(sp.queserasCount ?? 0),
      };
    }

    const esServicioTransporte = (item: any) => {
      const tid = Number(item?.controlRutaId ?? item?.ControlRutaId ?? 0);
      if (tid > 0 && ticketLitrosServicioMap.has(tid)) {
        const split = ticketLitrosServicioMap.get(tid)!;
        if (split.transp > 0 && split.ruta === 0) return true;
        if (split.ruta > 0 && split.transp === 0) return false;
        // Ticket mixto: si el ítem tiene tipoServicio explícito, respetarlo; si es entrega externa directa, suele ser Transporte
        if (esServicioTransporteBase(item)) return true;
      }
      return esServicioTransporteBase(item);
    };

    const companiasCat = companiasCache;
    const esReceptoria = (item: any) => {
      if (!item) return false;
      if (esReceptoriaPrincipal(item)) return true;
      const cId = Number(item.companiaId ?? item.CompaniaId ?? 0);
      const nom = String(item.companiaNombre ?? item.nombreCompania ?? item.nombre ?? '').toUpperCase().trim();
      const compCat = companiasCat.find(
        (c: any) => (cId > 0 && Number(c.id) === cId) || (nom && String(c.nombre || '').toUpperCase().trim() === nom)
      );
      if (compCat && esReceptoriaPrincipal(compCat)) return true;
      return esReceptoriaPrincipal(nom);
    };

    // 1. RECOLECCIÓN EN CAMPO (TODO lo recogido en fincas; la porción confirmada se calcula por pierna confirmada)
    const rutasTipo1 = rutas.filter((r) => !esServicioTransporteBase(r));
    const ltsRutaFincas = rutasTipo1.reduce((sum, r) => sum + Number(r.litros || r.litrosLeche || 0), 0);
    const fincasRutaCount = new Set(rutasTipo1.map((r) => r.fincaId || r.fincaNombre)).size;

    const rutasTipo2 = rutas.filter((r) => esServicioTransporteBase(r));
    const ltsTranspFincas = rutasTipo2.reduce((sum, r) => sum + Number(r.litros || r.litrosLeche || 0), 0);
    const fincasTranspCount = new Set(rutasTipo2.map((r) => r.fincaId || r.fincaNombre)).size;

    // Tickets que tienen alguna fila sin ControlRutaId (recolección histórica directa = confirmada)
    const ltsRutaSinTicket = rutasTipo1
      .filter((r: any) => !r?.controlRutaId && !r?.ControlRutaId)
      .reduce((sum, r) => sum + Number(r.litros || r.litrosLeche || 0), 0);
    const ltsTranspSinTicket = rutasTipo2
      .filter((r: any) => !r?.controlRutaId && !r?.ControlRutaId)
      .reduce((sum, r) => sum + Number(r.litros || r.litrosLeche || 0), 0);

    // Estado de confirmación de cada ticket (ControlRutaId) desde TB_RUTAS_RECOLECCION
    const ticketConfirmadoRutaMap = new Map<number, boolean>();
    rutas.forEach((r: any) => {
      const tid = Number(r?.controlRutaId ?? r?.ControlRutaId ?? 0);
      if (tid <= 0) return;
      if (esTicketRutaConfirmado(r)) {
        ticketConfirmadoRutaMap.set(tid, true);
      } else if (!ticketConfirmadoRutaMap.has(tid)) {
        ticketConfirmadoRutaMap.set(tid, false);
      }
    });

    // 2. ENTREGAS FÍSICAS CONFIRMADAS EN SILOS (RECEPTORÍA PRINCIPAL)
    const entregasConfirmadas = entregas.filter((e: any) => {
      const est = String(e?.estadoViaje ?? e?.EstadoViaje ?? '').toUpperCase().trim();
      if (!est) return true; // Entregas manuales directas sin estado de viaje pendiente
      return !['EN VIA', 'EN_TRANSITO', 'PENDIENTE', 'ABIERTO', 'EN RUTA', 'EN_RECEPTORIA'].includes(est);
    });

    const descargasSilos = entregasConfirmadas.filter((e) => esReceptoria(e));
    const ltsTotalEntradasSilos = descargasSilos.reduce((sum, e) => sum + Number(e.litros || e.litrosEntregados || 0), 0);

    // 3. DESPACHOS CONFIRMADOS A COMPAÑÍAS / QUESERAS (EXCLUYENDO 'EN VIA' Y EVITANDO DOBLE CONTEO)
    const despachosConfirmadosExternos = despachos.filter((d) => !esReceptoria(d) && esDespachoConfirmado(d));
    const despachosEnViaExternos = despachos.filter((d) => !esReceptoria(d) && !esDespachoConfirmado(d));
    const despachosEnViaCount = despachosEnViaExternos.length;
    const despachosEnViaLitros = despachosEnViaExternos.reduce(
      (sum, d) => sum + Number(d.litrosDespachados || d.litros || 0),
      0
    );
    const ticketsConDespachoEnVia = new Set<number>(
      despachosEnViaExternos
        .map((d: any) => Number(d?.controlRutaId ?? d?.ControlRutaId ?? 0))
        .filter((id) => id > 0)
    );

    const controlRutaIdsEnDespachos = new Set<number>(
      despachosConfirmadosExternos
        .map((d: any) => Number(d?.controlRutaId ?? d?.ControlRutaId ?? 0))
        .filter((id) => id > 0)
    );

    // Litros de finca vs litros ya descargados en Silos por cada ticket (ControlRutaId)
    const fincasLitrosPorTicket = new Map<number, number>();
    rutas.forEach((r: any) => {
      const tid = Number(r?.controlRutaId ?? r?.ControlRutaId ?? 0);
      if (tid > 0) fincasLitrosPorTicket.set(tid, (fincasLitrosPorTicket.get(tid) || 0) + Number(r.litros || r.litrosLeche || 0));
    });
    const silosLitrosPorTicket = new Map<number, number>();
    descargasSilos.forEach((e: any) => {
      const tid = Number(e?.controlRutaId ?? e?.ControlRutaId ?? 0);
      if (tid > 0) silosLitrosPorTicket.set(tid, (silosLitrosPorTicket.get(tid) || 0) + Number(e.litros || e.litrosEntregados || 0));
    });

    const esSalidaDesdeSilosDeTicket = (item: any, tid: number) => {
      if (item?.esSalidaDeSilo === true) return true;
      const obs = String(item?.observacion ?? item?.Observacion ?? '').toUpperCase();
      if (
        obs.includes('RECARGA Y DESPACHO') ||
        obs.includes('DESDE RECEPTOR') ||
        obs.includes('DESPACHO DESDE SILO') ||
        obs.includes('SALIDA DE TANQUE')
      ) {
        return true;
      }
      const ltsSilos = silosLitrosPorTicket.get(tid) || 0;
      const ltsFinca = fincasLitrosPorTicket.get(tid) || 0;
      return ltsSilos > 0 && ltsFinca > 0 && ltsSilos >= ltsFinca * 0.95;
    };

    // Entregas directas desde ruta confirmadas que NO estén ya en despachosConfirmadosExternos ni sean salidas de silos
    const entregasDirectasSinDuplicar = entregasConfirmadas.filter((e: any) => {
      if (esReceptoria(e)) return false;
      const tid = Number(e?.controlRutaId ?? e?.ControlRutaId ?? 0);
      if (tid <= 0) return false;
      if (esSalidaDesdeSilosDeTicket(e, tid)) return false;
      return !controlRutaIdsEnDespachos.has(tid);
    });

    // Separar despachos externos entre DIRECTOS (Finca ➔ Planta) y SALIDAS DE SILOS (Receptoría ➔ Planta)
    const despachosDirectosConfirmados = despachosConfirmadosExternos.filter((d: any) => {
      const tid = Number(d?.controlRutaId ?? d?.ControlRutaId ?? 0);
      if (tid <= 0) return false;
      return !esSalidaDesdeSilosDeTicket(d, tid);
    });
    const despachosDesdeSilosConfirmados = despachosConfirmadosExternos.filter((d: any) => {
      const tid = Number(d?.controlRutaId ?? d?.ControlRutaId ?? 0);
      if (tid <= 0) return true;
      return esSalidaDesdeSilosDeTicket(d, tid);
    });

    // Asignación EXACTA por ticket (soporta tickets mixtos con fincas de ambos servicios sin cruzar litros)
    const directDespPorTicket = new Map<number, number>();
    const directRecPorTicket = new Map<number, number>();
    const directCountPorTicket = new Map<number, number>();
    despachosDirectosConfirmados.forEach((d: any) => {
      const tid = Number(d?.controlRutaId ?? d?.ControlRutaId ?? 0);
      if (tid <= 0) return;
      const desp = Number(d.litrosDespachados || d.litros || 0);
      const rec = Number(d.litrosRecibidosCompania || d.litrosConfirmados || d.litrosDespachados || d.litros || 0);
      directDespPorTicket.set(tid, (directDespPorTicket.get(tid) || 0) + desp);
      directRecPorTicket.set(tid, (directRecPorTicket.get(tid) || 0) + rec);
      directCountPorTicket.set(tid, (directCountPorTicket.get(tid) || 0) + 1);
    });
    entregasDirectasSinDuplicar.forEach((e: any) => {
      const tid = Number(e?.controlRutaId ?? e?.ControlRutaId ?? 0);
      if (tid <= 0) return;
      const lts = Number(e.litros || e.litrosEntregados || 0);
      directDespPorTicket.set(tid, (directDespPorTicket.get(tid) || 0) + lts);
      directRecPorTicket.set(tid, (directRecPorTicket.get(tid) || 0) + lts);
      directCountPorTicket.set(tid, (directCountPorTicket.get(tid) || 0) + 1);
    });

    const todosTicketIds = new Set<number>([
      ...Array.from(ticketLitrosServicioMap.keys()),
      ...Array.from(silosLitrosPorTicket.keys()),
      ...Array.from(directDespPorTicket.keys()),
    ]);

    let ltsRutaReceptoria = 0;
    let ltsTranspEnSilos = 0;
    let ltsRutaDirecta = 0;
    let ltsTranspDirecta = 0;
    let ltsRutaConfirmadaFincas = ltsRutaSinTicket;
    let ltsTranspConfirmadaFincas = ltsTranspSinTicket;
    let descargasRutaCount = 0;
    let plantasTranspCount = 0;
    let despachosRutaDirectosCount = 0;
    const queserasRutaSet = new Set<any>();

    todosTicketIds.forEach((tid) => {
      const fSplit = ticketLitrosServicioMap.get(tid) || { ruta: 0, transp: 0 };
      const silos = silosLitrosPorTicket.get(tid) || 0;
      const dirDesp = directDespPorTicket.get(tid) || 0;
      const dirRec = directRecPorTicket.get(tid) || 0;
      const dirCount = directCountPorTicket.get(tid) || 0;
      const ticketFinalizado = ticketConfirmadoRutaMap.get(tid) === true;
      const tieneEntregaConfirmada = silos > 0 || dirDesp > 0;
      // Si el ticket figura FINALIZADO en ruta pero su único despacho directo aún sigue EN VIA (ej. #21514/#20871),
      // todavía NO se cuenta como confirmado para evitar mermas falsas.
      const bloqueadoPorEnVia = !tieneEntregaConfirmada && ticketsConDespachoEnVia.has(tid);

      if (fSplit.ruta > 0 && fSplit.transp === 0) {
        ltsRutaReceptoria += silos;
        ltsRutaDirecta += dirRec;
        if (silos > 0) descargasRutaCount += 1;
        despachosRutaDirectosCount += dirCount;
        if ((ticketFinalizado && !bloqueadoPorEnVia) || tieneEntregaConfirmada) {
          ltsRutaConfirmadaFincas += fSplit.ruta;
        }
      } else if (fSplit.transp > 0 && fSplit.ruta === 0) {
        ltsTranspEnSilos += silos;
        ltsTranspDirecta += dirRec;
        plantasTranspCount += dirCount;
        if ((ticketFinalizado && !bloqueadoPorEnVia) || tieneEntregaConfirmada) {
          ltsTranspConfirmadaFincas += fSplit.transp;
        }
      } else if (fSplit.ruta > 0 && fSplit.transp > 0) {
        // Ticket mixto: las entregas directas a planta corresponden prioritariamente a Transporte de Terceros
        // hasta cubrir su recolección; el remanente de ambos servicios reparte proporcionalmente los litros en Silos.
        // Además, si una pierna ya fue confirmada (ej. Colona FINALIZADO en #21505) mientras la otra sigue pendiente
        // en Receptoría, solo la pierna confirmada suma a Recolectado Confirmado (evitando sobrantes falsos).
        const transpDirDesp = Math.min(dirDesp, fSplit.transp);
        const transpDirRec = dirDesp > 0 ? Math.round(dirRec * (transpDirDesp / dirDesp)) : 0;
        const rutaDirDesp = Math.max(0, dirDesp - transpDirDesp);
        const rutaDirRec = Math.max(0, dirRec - transpDirRec);

        const transpRem = Math.max(0, fSplit.transp - transpDirDesp);
        const rutaRem = Math.max(0, fSplit.ruta - rutaDirDesp);
        const totalRem = rutaRem + transpRem;
        const transpSilo = totalRem > 0 ? Math.round(silos * (transpRem / totalRem)) : 0;
        const rutaSilo = silos - transpSilo;

        ltsTranspDirecta += transpDirRec;
        ltsRutaDirecta += rutaDirRec;
        ltsTranspEnSilos += transpSilo;
        ltsRutaReceptoria += rutaSilo;

        if (rutaSilo > 0) descargasRutaCount += 1;
        if (transpDirRec > 0) plantasTranspCount += dirCount;
        if (rutaDirRec > 0) despachosRutaDirectosCount += dirCount;

        if (ticketFinalizado && !bloqueadoPorEnVia) {
          ltsRutaConfirmadaFincas += fSplit.ruta;
          ltsTranspConfirmadaFincas += fSplit.transp;
        } else {
          // Confirmación parcial por pierna (ej. directa confirmada mientras silos sigue pendiente, o viceversa)
          const transpConf = Math.min(fSplit.transp, transpDirDesp + (silos > 0 ? transpRem : 0));
          const rutaConf = Math.min(fSplit.ruta, rutaDirDesp + (silos > 0 ? rutaRem : 0));
          ltsTranspConfirmadaFincas += transpConf;
          ltsRutaConfirmadaFincas += rutaConf;
        }
      } else {
        // Sin filas de recolección asociadas: clasificar por el origen del registro
        ltsRutaReceptoria += silos;
        ltsRutaDirecta += dirRec;
        if (silos > 0) descargasRutaCount += 1;
        despachosRutaDirectosCount += dirCount;
      }
    });

    const ltsRutaPendienteFincas = Math.max(0, ltsRutaFincas - ltsRutaConfirmadaFincas);
    const ltsTranspPendienteFincas = Math.max(0, ltsTranspFincas - ltsTranspConfirmadaFincas);

    // Sumar descargas en silos manuales sin ControlRutaId
    descargasSilos
      .filter((e: any) => !Number(e?.controlRutaId ?? e?.ControlRutaId ?? 0))
      .forEach((e: any) => {
        const lts = Number(e.litros || e.litrosEntregados || 0);
        if (esServicioTransporteBase(e)) {
          ltsTranspEnSilos += lts;
        } else {
          ltsRutaReceptoria += lts;
          descargasRutaCount += 1;
        }
      });

    // Despachos desde silos clasificados por servicio (sin ControlRutaId o salidas de silo)
    const despachosSiloRuta = despachosDesdeSilosConfirmados.filter((d) => !esServicioTransporte(d));
    const despachosSiloTransp = despachosDesdeSilosConfirmados.filter((d) => esServicioTransporte(d));

    const ltsSiloDespachadoRutaRec = despachosSiloRuta.reduce(
      (sum, d) => sum + Number(d.litrosRecibidosCompania || d.litrosConfirmados || d.litrosDespachados || d.litros || 0),
      0
    );
    const ltsSiloDespachadoTranspRec = despachosSiloTransp.reduce(
      (sum, d) => sum + Number(d.litrosRecibidosCompania || d.litrosConfirmados || d.litrosDespachados || d.litros || 0),
      0
    );

    const ltsSalidasSilosDespachado = despachosDesdeSilosConfirmados.reduce(
      (sum, d) => sum + Number(d.litrosDespachados || d.litros || 0),
      0
    );
    const ltsSalidasSilosRecibido = ltsSiloDespachadoRutaRec + ltsSiloDespachadoTranspRec;

    // Totales despachados/recibidos por servicio (cuadran exactamente con totalRecibidoQueseras)
    const ltsRutaDespachada = ltsSiloDespachadoRutaRec + ltsRutaDirecta;
    const despachosRutaCount = despachosSiloRuta.length + despachosRutaDirectosCount;
    despachosSiloRuta.forEach((d) => queserasRutaSet.add(d.companiaId || d.nombreCompania || d.companiaNombre));
    despachosDirectosConfirmados.forEach((d: any) => {
      const tid = Number(d?.controlRutaId ?? d?.ControlRutaId ?? 0);
      const fSplit = ticketLitrosServicioMap.get(tid);
      if (!fSplit || fSplit.transp === 0) {
        queserasRutaSet.add(d.companiaId || d.nombreCompania || d.companiaNombre);
      }
    });
    const queserasRutaCount = queserasRutaSet.size;

    const ltsTranspTotalEntregadoPlanta = ltsSiloDespachadoTranspRec + ltsTranspDirecta;
    const despachosTranspCount = despachosSiloTransp.length + plantasTranspCount;
    const ltsTranspDespachada = ltsTranspTotalEntregadoPlanta;

    // 4. MERMAS Y SOBRANTES (ESTRICTAMENTE SOBRE TICKETS CONFIRMADOS)
    const diffRutaLitros =
      ltsRutaConfirmadaFincas > 0 ? ltsRutaReceptoria + ltsRutaDirecta - ltsRutaConfirmadaFincas : 0;
    const esSobranteRuta = diffRutaLitros > 0;
    const mermaRutaLitros = Math.abs(diffRutaLitros);
    const mermaRutaPct = ltsRutaConfirmadaFincas > 0 ? (mermaRutaLitros / ltsRutaConfirmadaFincas) * 100 : 0;

    const diffTranspLitros =
      ltsTranspConfirmadaFincas > 0 ? ltsTranspDirecta + ltsTranspEnSilos - ltsTranspConfirmadaFincas : 0;
    const esSobranteTransp = diffTranspLitros > 0;
    const mermaTranspLitros = Math.abs(diffTranspLitros);
    const mermaTranspPct = ltsTranspConfirmadaFincas > 0 ? (mermaTranspLitros / ltsTranspConfirmadaFincas) * 100 : 0;

    // Stock real en silos desde Balance Volumétrico (ya corregido para respetar Día vs Semana)
    const stockInicialSilos = Number(bal?.stockInicialTanque ?? 0);
    const stockActualSilos = Number(bal?.stockActualTanque ?? 0);
    const ltsRutaEnTanque = stockActualSilos;

    // 5. CONSOLIDADO GENERAL (RUTA + TRANSPORTE)
    const ltsTotalLitrosGlobal = ltsRutaFincas + ltsTranspFincas;
    const ltsTotalConfirmadoGlobal = ltsRutaConfirmadaFincas + ltsTranspConfirmadaFincas;
    const ltsTotalPendienteGlobal = ltsRutaPendienteFincas + ltsTranspPendienteFincas;
    const totalFincasGlobal = fincasRutaCount + fincasTranspCount;
    const ltsTotalReceptoriaGlobal = ltsTotalEntradasSilos;
    const totalPlantasGlobal = descargasSilos.length;
    const ltsTotalDespachado = ltsRutaDespachada + ltsTranspDespachada;
    const totalDespachosGlobalCount = despachosRutaCount + despachosTranspCount;
    const ltsTotalEnTanqueGlobal = stockActualSilos;

    // 6. VARIACIÓN EN QUESERAS (Comparando exactamente Despachado vs Recibido sobre los MISMOS despachos confirmados)
    const totalDespachadoQueserasConfirmado = despachosConfirmadosExternos.reduce(
      (sum, d) => sum + Number(d.litrosDespachados || d.litros || 0),
      0
    );
    const totalRecibidoQueseras = despachosConfirmadosExternos.reduce(
      (sum, d) => sum + Number(d.litrosRecibidosCompania || d.litrosConfirmados || d.litrosDespachados || d.litros || 0),
      0
    );
    const variacionQueseras = totalRecibidoQueseras - totalDespachadoQueserasConfirmado;
    const variacionPct =
      totalDespachadoQueserasConfirmado > 0 ? (Math.abs(variacionQueseras) / totalDespachadoQueserasConfirmado) * 100 : 0;

    // Merma / Sobrante Consolidado (Fuente única del servidor: BalanceVolumetricoCalculator cuando está disponible)
    const ajusteFinalSiloLitros = Number(bal?.ajusteFinalSiloLitros ?? 0);
    const variacionSoloSilos = ltsSalidasSilosRecibido - ltsSalidasSilosDespachado;
    const diffGlobalLitros =
      bal && bal.totalMermaConsolidada !== undefined && bal.totalMermaConsolidada !== null
        ? -Number(bal.totalMermaConsolidada)
        : diffRutaLitros + diffTranspLitros + variacionSoloSilos + ajusteFinalSiloLitros;
    const esSobranteGlobal = diffGlobalLitros > 0;
    const mermaGlobalLitros = Math.abs(diffGlobalLitros);
    const mermaGlobalPct =
      bal && bal.porcentajeMermaConsolidada !== undefined && bal.porcentajeMermaConsolidada !== null
        ? Number(bal.porcentajeMermaConsolidada)
        : ltsTotalConfirmadoGlobal > 0
        ? (mermaGlobalLitros / ltsTotalConfirmadoGlobal) * 100
        : 0;

    return {
      ltsRutaFincas,
      ltsRutaConfirmadaFincas,
      ltsRutaPendienteFincas,
      fincasRutaCount,
      ltsRutaReceptoria,
      ltsRutaDirecta,
      descargasRutaCount,
      ltsRutaDespachada,
      despachosRutaCount,
      queserasRutaCount,
      diffRutaLitros,
      mermaRutaLitros,
      mermaRutaPct,
      esSobranteRuta,
      ltsRutaEnTanque,
      stockInicialSilos,

      ltsTranspFincas,
      ltsTranspConfirmadaFincas,
      ltsTranspPendienteFincas,
      fincasTranspCount,
      ltsTranspReceptoria: ltsTranspDirecta,
      ltsTranspDirecta,
      ltsTranspEnSilos,
      ltsTranspTotalEntregadoPlanta,
      plantasTranspCount,
      ltsTranspDespachada,
      despachosTranspCount,
      diffTranspLitros,
      esSobranteTransp,
      mermaTranspLitros,
      mermaTranspPct,
      ltsTranspEnTanque: ltsTranspEnSilos,

      ltsTotalLitrosGlobal,
      ltsTotalConfirmadoGlobal,
      ltsTotalPendienteGlobal,
      totalFincasGlobal,
      ltsTotalReceptoriaGlobal,
      ltsTotalDirectaGlobal: ltsRutaDirecta + ltsTranspDirecta,
      totalPlantasGlobal,
      ltsTotalDespachado,
      totalDespachosGlobalCount,
      despachosEnViaCount,
      despachosEnViaLitros,
      ltsTotalEnTanqueGlobal,
      ajusteFinalSiloLitros,
      diffGlobalLitros,
      mermaGlobalLitros,
      mermaGlobalPct,
      esSobranteGlobal,

      totalDespachadoQueserasConfirmado,
      totalRecibidoQueseras,
      ltsSalidasSilosDespachado,
      ltsSalidasSilosRecibido,
      variacionQueseras,
      variacionPct,
      despachosExternosCount: despachosConfirmadosExternos.length,
      queserasExternasCount: new Set(
        despachosConfirmadosExternos.map((d) => d.companiaId || d.nombreCompania || d.companiaNombre)
      ).size,
    };
  }, [rutas, entregas, despachos, dashboardData?.balance, companiasCache, ticketLitrosServicioMap]);

  // Datos para Gráficos (100% sincronizados con filtroServicio + solo confirmados en destinos)
  const rutasFiltradasServicio = useMemo(() => {
    if (filtroServicio === 'ruta') return rutas.filter((r) => !esServicioTransporteBase(r));
    if (filtroServicio === 'transporte') return rutas.filter((r) => esServicioTransporteBase(r));
    return rutas;
  }, [rutas, filtroServicio]);

  // 1. Desempeño por Conductor (Sincronizado con el día/semana y servicio seleccionado)
  const conductoresData = useMemo(() => {
    const map = new Map<string, { litros: number; viajes: Set<number> }>();
    rutasFiltradasServicio.forEach((r: any) => {
      const chofer = r.conductorNombre || r.nombreConductor || `Chofer #${r.conductorId || 'N/A'}`;
      const entry = map.get(chofer) || { litros: 0, viajes: new Set<number>() };
      entry.litros += Number(r.litros || r.litrosLeche || 0);
      if (r.controlRutaId || r.ControlRutaId) entry.viajes.add(Number(r.controlRutaId || r.ControlRutaId));
      map.set(chofer, entry);
    });

    const sorted = Array.from(map.entries()).sort((a, b) => b[1].litros - a[1].litros).slice(0, 8);
    const labels = sorted.map(([k]) => k);
    const litros = sorted.map(([, v]) => v.litros);
    return {
      labels: labels.length ? labels : ['Sin datos'],
      datasets: [
        {
          label: 'Litros Recolectados',
          data: litros.length ? litros : [0],
          backgroundColor: 'rgba(59, 130, 246, 0.75)',
          borderRadius: 6,
        },
      ],
    };
  }, [rutasFiltradasServicio]);

  // 2. Destino Logístico (Solo CONFIRMADOS, excluye Receptoría Principal, respeta filtroServicio, cero doble conteo)
  const companiasData = useMemo(() => {
    const companiasCat = companiasCache;
    const esCompaniaReceptoria = (d: any) => {
      if (esReceptoriaPrincipal(d)) return true;
      const cId = Number(d?.companiaId ?? d?.CompaniaId ?? 0);
      const nom = String(d?.companiaNombre ?? d?.nombreCompania ?? d?.nombre ?? '').toUpperCase().trim();
      const compCat = companiasCat.find(
        (c: any) => (cId > 0 && Number(c.id) === cId) || (nom && String(c.nombre || '').toUpperCase().trim() === nom)
      );
      return compCat ? esReceptoriaPrincipal(compCat) : false;
    };

    const pasaFiltroServicio = (d: any) => {
      const tid = Number(d?.controlRutaId ?? d?.ControlRutaId ?? 0);
      const split = tid > 0 ? ticketLitrosServicioMap.get(tid) : undefined;
      const esTransp = split
        ? split.transp > 0 && (split.ruta === 0 || esServicioTransporteBase(d) || !d?.esSalidaDeSilo)
        : esServicioTransporteBase(d);
      if (filtroServicio === 'ruta') return !esTransp;
      if (filtroServicio === 'transporte') return esTransp;
      return true;
    };

    const map = new Map<string, number>();
    despachos
      .filter((d) => !esCompaniaReceptoria(d) && esDespachoConfirmado(d) && pasaFiltroServicio(d))
      .forEach((d) => {
        const comp = d.companiaNombre || (d as any).nombreCompania || `Planta #${d.companiaId || '1'}`;
        const ltsConf = Number(d.litrosRecibidosCompania || d.litrosConfirmados || d.litrosDespachados || d.litros || 0);
        map.set(comp, (map.get(comp) || 0) + ltsConf);
      });
    const sorted = Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const labels = sorted.map(([k]) => k);
    const values = sorted.map(([, v]) => v);
    const hasValues = values.length > 0 && values.some((v) => v > 0);
    return {
      labels: hasValues ? labels : ['Sin datos'],
      datasets: [
        {
          data: hasValues ? values : [0],
          backgroundColor: ['#10b981', '#3b82f6', '#f59e0b', '#8b5cf6', '#ec4899'],
        },
      ],
    };
  }, [despachos, companiasCache, filtroServicio, ticketLitrosServicioMap]);

  // 4. Leche Ácida por Finca (Sincronizado con el día/semana y servicio seleccionado)
  const acidaData = useMemo(() => {
    const map = new Map<string, number>();
    rutasFiltradasServicio
      .filter((r) => r.esAcida)
      .forEach((r) => {
        const finca = r.fincaNombre || `Finca #${r.fincaId || 'N/A'}`;
        map.set(finca, (map.get(finca) || 0) + Number(r.litros || r.litrosLeche || 0));
      });
    const sorted = Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const labels = sorted.map(([k]) => k);
    const values = sorted.map(([, v]) => v);
    return {
      labels: labels.length ? labels : ['Sin incidencias'],
      datasets: [
        {
          label: 'Litros Ácidos',
          data: values.length ? values : [0],
          backgroundColor: 'rgba(244, 63, 94, 0.8)',
          borderRadius: 6,
        },
      ],
    };
  }, [rutasFiltradasServicio]);

  // 5. Histórico Semanas (Tendencia Operativa Real 1:1 desde Backend)
  const tendenciaSemanasData = useMemo(() => {
    if (dashboardAvanzado?.tendenciaSemanas && dashboardAvanzado.tendenciaSemanas.length > 0) {
      const labels = dashboardAvanzado.tendenciaSemanas.map((t: any) => t.semana || `Sem #${t.cicloId}`);
      const recolectado = dashboardAvanzado.tendenciaSemanas.map((t: any) => Number(t.recolectado || 0));
      const entregado = dashboardAvanzado.tendenciaSemanas.map((t: any) => Number(t.entregado || 0));
      return {
        labels: labels.length ? labels : ['Semana Activa'],
        datasets: [
          {
            label: 'Total Recolectado (Lts)',
            data: recolectado.length ? recolectado : [metricas.ltsTotalLitrosGlobal],
            borderColor: '#4f46e5',
            backgroundColor: 'rgba(79, 70, 229, 0.1)',
            fill: true,
            tension: 0.3,
          },
          {
            label: 'Total Entregado Receptoría (Lts)',
            data: entregado.length ? entregado : [metricas.ltsTotalReceptoriaGlobal],
            borderColor: '#10b981',
            backgroundColor: 'rgba(16, 185, 129, 0.1)',
            fill: true,
            tension: 0.3,
          },
        ],
      };
    }

    const hoyTime = Date.now();
    const ultimosCiclos = [...(ciclos || [])]
      .filter((c: any) => {
        const est = String(c.estado || c.Estado || '').toUpperCase();
        if (est === 'PROGRAMADO') return false;
        const fIni = c.fechaInicio || c.FechaInicio;
        if (fIni && new Date(fIni).getTime() > hoyTime) return false;
        return Number(c.totalLitros || 0) > 0 || est === 'ABIERTO';
      })
      .sort((a: any, b: any) => new Date(b.fechaInicio || b.FechaInicio || 0).getTime() - new Date(a.fechaInicio || a.FechaInicio || 0).getTime())
      .slice(0, cantSemanasTendencia)
      .reverse();
    const labels = ultimosCiclos.map((c: any) => c.codigo || `Sem #${c.numeroSemana || c.id}`);
    const recolectado = ultimosCiclos.map((c: any) => Number(c.totalLitros || 0));
    const entregado = ultimosCiclos.map((c: any) => Number(c.totalLitrosReceptoria || 0));

    return {
      labels: labels.length ? labels : ['Semana Activa'],
      datasets: [
        {
          label: 'Total Recolectado (Lts)',
          data: recolectado.length ? recolectado : [metricas.ltsTotalLitrosGlobal],
          borderColor: '#4f46e5',
          backgroundColor: 'rgba(79, 70, 229, 0.1)',
          fill: true,
          tension: 0.3,
        },
        {
          label: 'Total Entregado Receptoría (Lts)',
          data: entregado.length ? entregado : [metricas.ltsTotalReceptoriaGlobal],
          borderColor: '#10b981',
          backgroundColor: 'rgba(16, 185, 129, 0.1)',
          fill: true,
          tension: 0.3,
        },
      ],
    };
  }, [dashboardAvanzado, ciclos, cantSemanasTendencia, metricas]);

  return (
    <section id="tab-dashboard" className="tab-content active" style={{ display: 'block' }}>
      {/* CABECERA VISTA */}
      <div className="view-header">
        <div>
          <h1 className="view-title">Tablero de Control y Métricas</h1>
          <p className="view-subtitle">
            Resumen en vivo de recolección en fincas, entregas en receptoría y cuadre de mermas
          </p>
        </div>
        <div className="view-actions">
          {canCreateRutas && (
            <Link to="/rutas" className="btn btn-primary" id="btnNuevaRutaQuick">
              <i className="fa-solid fa-plus"></i> Registrar Recolección
            </Link>
          )}
        </div>
      </div>

      {/* BARRA SUPERIOR DE FILTROS Y CONTROLES (1 SOLA LÍNEA EN DESKTOP, 100% RESPONSIVE) */}
      <div
        className="dashboard-filter-toolbar"
        style={{
          marginBottom: '20px',
          width: '100%',
          boxSizing: 'border-box',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          padding: '10px 14px',
        }}
      >
        {/* LADO IZQUIERDO: Período + Tipo de Servicio */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', maxWidth: '100%' }}>
          {/* Filtro de Período (Día / Semana) */}
          <div className="filter-pills-bar" style={{ padding: '3px', gap: '3px', flexShrink: 0 }}>
            <button
              type="button"
              className={`filter-pill whitespace-nowrap ${modoDashboard === 'dia' ? 'active' : ''}`}
              id="btnModoDashboardDia"
              onClick={() => setModoDashboard('dia')}
              style={{ padding: '6px 11px', fontSize: '12.5px' }}
              title="Vista por Día"
            >
              <i className="fa-solid fa-calendar-day"></i> Día
            </button>
            <button
              type="button"
              className={`filter-pill whitespace-nowrap ${modoDashboard === 'semana' ? 'active' : ''}`}
              id="btnModoDashboardSemana"
              onClick={() => setModoDashboard('semana')}
              style={{ padding: '6px 11px', fontSize: '12.5px' }}
              title="Vista por Semana"
            >
              <i className="fa-solid fa-calendar-week"></i> Semana
            </button>
          </div>

          {/* Filtro de Tipo de Servicio */}
          <div className="filter-pills-bar" id="filtroPillsServicioDashboard" style={{ padding: '3px', gap: '3px', flexShrink: 0 }}>
            <button
              type="button"
              className={`filter-pill whitespace-nowrap ${filtroServicio === 'todos' ? 'active' : ''}`}
              onClick={() => setFiltroServicio('todos')}
              style={{ padding: '6px 11px', fontSize: '12.5px' }}
              title="Todos los Servicios"
            >
              <i className="fa-solid fa-layer-group"></i> Todos
            </button>
            <button
              type="button"
              className={`filter-pill whitespace-nowrap ${filtroServicio === 'ruta' ? 'active' : ''}`}
              onClick={() => setFiltroServicio('ruta')}
              style={{ padding: '6px 11px', fontSize: '12.5px' }}
              title="Servicio RUTA"
            >
              <i className="fa-solid fa-road" style={{ color: filtroServicio === 'ruta' ? 'currentColor' : '#0284c7' }}></i> {labelServicioPropio}
            </button>
            <button
              type="button"
              className={`filter-pill whitespace-nowrap ${filtroServicio === 'transporte' ? 'active' : ''}`}
              onClick={() => setFiltroServicio('transporte')}
              style={{ padding: '6px 11px', fontSize: '12.5px' }}
              title="Servicio TRANSPORTE"
            >
              <i className="fa-solid fa-truck-fast" style={{ color: filtroServicio === 'transporte' ? 'currentColor' : '#7c3aed' }}></i> {labelServicioTerceros}
            </button>
          </div>
        </div>

        {/* LADO DERECHO: Selector de Fecha / Semana + Botón de Recarga (siempre contenido dentro de la barra) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '0 1 auto', maxWidth: '100%' }}>
          {modoDashboard === 'dia' ? (
            <div id="contenedorFiltroDia" style={{ display: 'flex', alignItems: 'center', gap: '8px', maxWidth: '100%' }}>
              <input
                type="date"
                id="filtroFechaDashboard"
                className="form-input"
                style={{ height: '38px', fontSize: '13px', width: '165px', maxWidth: '100%', fontWeight: 600, boxSizing: 'border-box' }}
                value={fechaFiltro}
                onChange={(e) => setFechaFiltro(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => refetch()}
                style={{ height: '38px', width: '38px', flexShrink: 0, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px' }}
                title="Refrescar métricas"
              >
                <i className={`fa-solid fa-rotate-right ${isLoading ? 'fa-spin' : ''}`}></i>
              </button>
            </div>
          ) : (
            <div id="contenedorFiltroSemana" style={{ display: 'flex', alignItems: 'center', gap: '8px', maxWidth: '100%' }}>
              <div style={{ width: '290px', maxWidth: 'calc(100vw - 110px)', minWidth: 0 }}>
                <SearchableSelect
                  value={cicloSeleccionado ? String(cicloSeleccionado) : ''}
                  onChange={(val) => setCicloSeleccionado(val ? Number(val) : undefined)}
                  placeholder="Seleccionar semana..."
                  options={ciclosOrdenados.map((c: any) => {
                    const esActiva = String(c.estado || c.Estado || '').toUpperCase() === 'ABIERTO';
                    const semNum = c.numeroSemana || c.NumeroSemana || c.codigo || c.id;
                    const fIniCorta = c.fechaInicio ? formatearFechaCorta(c.fechaInicio).slice(0, 5) : '';
                    const fFinCompleta = c.fechaFin ? formatearFechaCorta(c.fechaFin) : '';
                    const rangoFechas = fIniCorta && fFinCompleta ? `${fIniCorta} – ${fFinCompleta}` : '';
                    return {
                      value: String(c.id),
                      label: `Sem. ${semNum}${rangoFechas ? ` • ${rangoFechas}` : ''}${esActiva ? ' ★' : ''}`,
                    };
                  })}
                />
              </div>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => refetch()}
                style={{ height: '38px', width: '38px', flexShrink: 0, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px' }}
                title="Refrescar métricas"
              >
                <i className={`fa-solid fa-rotate-right ${isLoading ? 'fa-spin' : ''}`}></i>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* PESTAÑAS PRINCIPALES: RESUMEN OPERATIVO vs GRÁFICOS ANALÍTICOS */}
      {puedeVerSeccion('DASHBOARD_GRAFICOS') && (
        <div
          style={{
            display: 'inline-flex',
            gap: '6px',
            padding: '4px',
            borderRadius: '10px',
            background: 'var(--t-card, #ffffff)',
            border: '1px solid var(--t-border, #e2e8f0)',
            marginBottom: '18px',
          }}
        >
          <button
            type="button"
            onClick={() => setVistaTab('resumen')}
            className={`btn btn-sm ${vistaTab === 'resumen' ? 'btn-primary' : ''}`}
            style={{
              height: '32px',
              padding: '0 14px',
              borderRadius: '7px',
              fontSize: '12.5px',
              fontWeight: 700,
              border: 'none',
              background: vistaTab === 'resumen' ? undefined : 'transparent',
              color: vistaTab === 'resumen' ? '#ffffff' : 'var(--t-text-muted, #475569)',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <i className="fa-solid fa-gauge-high"></i> Resumen Operativo
          </button>
          <button
            type="button"
            onClick={() => setVistaTab('graficos')}
            className={`btn btn-sm ${vistaTab === 'graficos' ? 'btn-primary' : ''}`}
            style={{
              height: '32px',
              padding: '0 14px',
              borderRadius: '7px',
              fontSize: '12.5px',
              fontWeight: 700,
              border: 'none',
              background: vistaTab === 'graficos' ? undefined : 'transparent',
              color: vistaTab === 'graficos' ? '#ffffff' : 'var(--t-text-muted, #475569)',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <i className="fa-solid fa-chart-line"></i> Gráficos Analíticos
          </button>
        </div>
      )}

      {/* BLOQUE 1: MÉTRICAS DEL SERVICIO DE RUTA (solo cuando el usuario filtra por Ruta) */}
      {vistaTab === 'resumen' && puedeVerSeccion('DASHBOARD_METRICAS_RUTA') && filtroServicio === 'ruta' && (
        <div id="bloqueMetricsRuta" style={{ marginBottom: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
            <h3
              style={{
                fontSize: '13.5px',
                fontWeight: 800,
                color: '#60a5fa',
                textTransform: 'uppercase',
                letterSpacing: '0.5px',
                margin: 0,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <i className="fa-solid fa-road"></i> MÉTRICAS — ENTRADAS {nombreCortoUpper}
            </h3>
            <span
              className="badge"
              style={{
                background: 'rgba(96, 165, 250, 0.15)',
                color: '#60a5fa',
                border: '1px solid rgba(96, 165, 250, 0.3)',
                fontWeight: 700,
                fontSize: '11px',
              }}
            >
              RECOLECCIÓN EN FINCAS DE RUTA
            </span>
          </div>

          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
            {/* 1. Recolección Fincas */}
            <div className="kpi-card glass-blue">
              <div className="kpi-icon-wrap">
                <i className="fa-solid fa-cow"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">{labelEntradasPropia}</span>
                <div className="kpi-value" id="kpiRutaLitrosFincas">
                  {metricas.ltsRutaFincas.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot" id="kpiRutaFincasCount">
                  {metricas.fincasRutaCount} Fincas recolectadas
                  {metricas.ltsRutaPendienteFincas > 0 && (
                    <span style={{ display: 'block', color: '#d97706', fontWeight: 700, fontSize: '11px' }}>
                      Pend. confirmar: {metricas.ltsRutaPendienteFincas.toLocaleString()} Lts
                    </span>
                  )}
                </span>
              </div>
            </div>

            {/* 2. Entrada a Silos */}
            <div className="kpi-card glass-emerald">
              <div className="kpi-icon-wrap">
                <i className="fa-solid fa-building"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">Entrada a Silos</span>
                <div className="kpi-value" id="kpiRutaLitrosReceptoria">
                  {metricas.ltsRutaReceptoria.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot" id="kpiRutaPlantasCount">
                  {metricas.descargasRutaCount} Descargas en Silos
                </span>
              </div>
            </div>

            {/* 3. En Tanque RUTA */}
            <div
              className="kpi-card glass-cyan"
              style={{ background: 'rgba(6, 182, 212, 0.1)', border: '1px solid rgba(6, 182, 212, 0.25)' }}
            >
              <div className="kpi-icon-wrap" style={{ background: 'rgba(6, 182, 212, 0.18)', color: '#0891b2' }}>
                <i className="fa-solid fa-boxes-stacked"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">Stock en Silos (Tanques)</span>
                <div className="kpi-value" id="kpiRutaLitrosEnTanque" style={{ color: '#0891b2' }}>
                  {metricas.ltsRutaEnTanque.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot" style={{ color: '#0e7490', fontWeight: 600 }}>
                  {metricas.stockInicialSilos > 0
                    ? `Inventario total • Inicial: ${metricas.stockInicialSilos.toLocaleString()} Lts`
                    : 'Inventario físico en tanques'}
                </span>
              </div>
            </div>

            {/* 4. Despachada RUTA */}
            <div className="kpi-card glass-purple">
              <div className="kpi-icon-wrap">
                <i className="fa-solid fa-truck-arrow-right"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">Despachada RUTA</span>
                <div className="kpi-value">
                  {metricas.ltsRutaDespachada.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot">
                  {metricas.despachosRutaCount} Despacho{metricas.despachosRutaCount === 1 ? '' : 's'} a {metricas.queserasRutaCount} compañía{metricas.queserasRutaCount === 1 ? '' : 's'}
                </span>
              </div>
            </div>

            {/* 5. Merma / Sobrante Ruta */}
            <div className="kpi-card glass-amber" id="cardMermaRuta">
              <div className="kpi-icon-wrap">
                <i className={`fa-solid ${metricas.esSobranteRuta ? 'fa-arrow-trend-up' : 'fa-scale-unbalanced'}`}></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">{metricas.esSobranteRuta ? 'Sobrante RUTA' : 'Merma RUTA'}</span>
                <div className="kpi-value" id="kpiRutaMermaLitros" style={{ color: metricas.esSobranteRuta ? '#16a34a' : '#ea580c' }}>
                  {metricas.diffRutaLitros > 0 ? '+' : metricas.diffRutaLitros < 0 ? '-' : ''}{metricas.mermaRutaLitros.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot" id="kpiRutaMermaPct">
                  {metricas.diffRutaLitros === 0
                    ? '0.00% Merma (Cuadrado)'
                    : metricas.esSobranteRuta
                    ? `+${metricas.mermaRutaPct.toFixed(2)}% Sobrante en Silos`
                    : `-${metricas.mermaRutaPct.toFixed(2)}% Merma en Ruta`}
                </span>
              </div>
            </div>
          </div>

          {/* BANNER DE CUADRE DE BALANCE RUTA */}
          <div
            id="kpiRutaBalanceBanner"
            style={{
              marginTop: '10px',
              padding: '10px 16px',
              background: metricas.esSobranteRuta ? 'rgba(16, 185, 129, 0.08)' : 'rgba(59, 130, 246, 0.08)',
              border: `1px solid ${metricas.esSobranteRuta ? 'rgba(16, 185, 129, 0.25)' : 'rgba(59, 130, 246, 0.25)'}`,
              borderRadius: '10px',
              fontSize: '12.5px',
              color: metricas.esSobranteRuta ? '#065f46' : '#1e3a8a',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '8px',
            }}
          >
            <span>
              <i className="fa-solid fa-scale-balanced" style={{ color: metricas.esSobranteRuta ? '#10b981' : '#3b82f6', marginRight: '6px' }}></i>
              <strong>Cuadre de Balance RUTA (Confirmados):</strong> Recolectado Confirmado: {metricas.ltsRutaConfirmadaFincas.toLocaleString()} Lts |{' '}
              Entregado (Silos + Directa): {(metricas.ltsRutaReceptoria + metricas.ltsRutaDirecta).toLocaleString()} Lts | Variación:{' '}
              {metricas.diffRutaLitros > 0 ? '+' : ''}{metricas.diffRutaLitros.toLocaleString()} Lts
            </span>
            <span
              className="badge"
              style={{
                background: metricas.mermaRutaPct <= toleranciaMermaPct ? '#10b981' : metricas.esSobranteRuta ? '#059669' : '#f59e0b',
                color: 'white',
                fontWeight: 800,
                fontSize: '11px',
              }}
            >
              {metricas.mermaRutaPct <= toleranciaMermaPct
                ? '100% Cuadrado'
                : metricas.esSobranteRuta
                ? `+${metricas.mermaRutaPct.toFixed(1)}% Sobrante`
                : `${metricas.mermaRutaPct.toFixed(1)}% Desviación`}
            </span>
          </div>
        </div>
      )}

      {/* BLOQUE 2: MÉTRICAS DEL SERVICIO DE TRANSPORTE (solo cuando el usuario filtra por Transporte) */}
      {vistaTab === 'resumen' && puedeVerSeccion('DASHBOARD_METRICAS_TRANSPORTE') && filtroServicio === 'transporte' && (
        <div id="bloqueMetricsTransporte" style={{ marginBottom: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
            <h3
              style={{
                fontSize: '13.5px',
                fontWeight: 800,
                color: '#a78bfa',
                textTransform: 'uppercase',
                letterSpacing: '0.5px',
                margin: 0,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <i className="fa-solid fa-truck-fast"></i> MÉTRICAS — ENTRADAS TRANSPORTE DE TERCEROS
            </h3>
            <span
              className="badge"
              style={{
                background: 'rgba(167, 139, 250, 0.15)',
                color: '#a78bfa',
                border: '1px solid rgba(167, 139, 250, 0.3)',
                fontWeight: 700,
                fontSize: '11px',
              }}
            >
              TRANSPORTE DE TERCEROS
            </span>
          </div>

          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
            {/* 1. Recolección Fincas */}
            <div className="kpi-card glass-purple">
              <div className="kpi-icon-wrap">
                <i className="fa-solid fa-warehouse"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">{labelEntradasTerceros}</span>
                <div className="kpi-value" id="kpiTranspLitrosFincas">
                  {metricas.ltsTranspFincas.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot">{metricas.fincasTranspCount} Fincas transporte</span>
              </div>
            </div>

            {/* 2. Entrega en Plantas */}
            <div
              className="kpi-card glass-indigo"
              style={{ background: 'rgba(99, 102, 241, 0.12)', border: '1px solid rgba(99, 102, 241, 0.25)' }}
            >
              <div className="kpi-icon-wrap" style={{ background: 'rgba(99, 102, 241, 0.2)', color: '#818cf8' }}>
                <i className="fa-solid fa-building-circle-check"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">Entrega Directa Planta</span>
                <div className="kpi-value" id="kpiTranspLitrosReceptoria">
                  {metricas.ltsTranspDirecta.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot">{metricas.plantasTranspCount} Entrega{metricas.plantasTranspCount === 1 ? '' : 's'} directa{metricas.plantasTranspCount === 1 ? '' : 's'}</span>
              </div>
            </div>

            {/* 3. En Tránsito / Pendiente */}
            <div
              className="kpi-card glass-cyan"
              style={{ background: 'rgba(6, 182, 212, 0.1)', border: '1px solid rgba(6, 182, 212, 0.25)' }}
            >
              <div className="kpi-icon-wrap" style={{ background: 'rgba(6, 182, 212, 0.18)', color: '#0891b2' }}>
                <i className="fa-solid fa-boxes-stacked"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">Guardado en Silos</span>
                <div className="kpi-value" style={{ color: '#0891b2' }}>
                  {metricas.ltsTranspEnSilos.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot" style={{ color: '#0e7490', fontWeight: 600 }}>
                  Custodia en tanques
                </span>
              </div>
            </div>

            {/* 4. Despachado */}
            <div className="kpi-card glass-purple">
              <div className="kpi-icon-wrap">
                <i className="fa-solid fa-truck-arrow-right"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">Entregado Planta (Transp.)</span>
                <div className="kpi-value">
                  {metricas.ltsTranspDespachada.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot">
                  {metricas.despachosTranspCount} Entrega{metricas.despachosTranspCount === 1 ? '' : 's'} confirmada{metricas.despachosTranspCount === 1 ? '' : 's'}
                </span>
              </div>
            </div>

            {/* 5. Merma / Sobrante Transporte */}
            <div className="kpi-card glass-amber" id="cardMermaTransporte">
              <div className="kpi-icon-wrap">
                <i className="fa-solid fa-scale-balanced"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">{metricas.esSobranteTransp ? 'Sobrante TRANSPORTE' : 'Merma TRANSPORTE'}</span>
                <div className="kpi-value" id="kpiTranspMermaLitros" style={{ color: metricas.esSobranteTransp ? '#16a34a' : '#ea580c' }}>
                  {metricas.diffTranspLitros > 0 ? '+' : metricas.diffTranspLitros < 0 ? '-' : ''}{metricas.mermaTranspLitros.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot" id="kpiTranspMermaPct">
                  {metricas.diffTranspLitros === 0
                    ? '0.00% Merma (Cuadrado)'
                    : metricas.esSobranteTransp
                    ? `+${metricas.mermaTranspPct.toFixed(2)}% Sobrante`
                    : `-${metricas.mermaTranspPct.toFixed(2)}% Merma Ruta`}
                </span>
              </div>
            </div>
          </div>

          {/* BANNER DE CUADRE DE BALANCE TRANSPORTE */}
          <div
            id="kpiTranspBalanceBanner"
            style={{
              marginTop: '10px',
              padding: '10px 16px',
              background: 'rgba(167, 139, 250, 0.08)',
              border: '1px solid rgba(167, 139, 250, 0.25)',
              borderRadius: '10px',
              fontSize: '12.5px',
              color: '#4c1d95',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '8px',
            }}
          >
            <span>
              <i className="fa-solid fa-scale-balanced" style={{ color: '#8b5cf6', marginRight: '6px' }}></i>
              <strong>Cuadre Transporte (Confirmados):</strong> Recolectado Confirmado: {metricas.ltsTranspConfirmadaFincas.toLocaleString()} Lts |{' '}
              Entregado: {(metricas.ltsTranspDirecta + metricas.ltsTranspEnSilos).toLocaleString()} Lts (Directa: {metricas.ltsTranspDirecta.toLocaleString()} Lts + En Silos: {metricas.ltsTranspEnSilos.toLocaleString()} Lts) | Variación:{' '}
              {metricas.diffTranspLitros > 0 ? '+' : ''}{metricas.diffTranspLitros.toLocaleString()} Lts
            </span>
            <span
              className="badge"
              style={{
                background: metricas.mermaTranspPct <= toleranciaMermaPct ? '#10b981' : metricas.esSobranteTransp ? '#059669' : '#f59e0b',
                color: 'white',
                fontWeight: 800,
                fontSize: '11px',
              }}
            >
              {metricas.mermaTranspPct <= toleranciaMermaPct
                ? '100% Cuadrado'
                : metricas.esSobranteTransp
                ? `+${metricas.mermaTranspPct.toFixed(1)}% Sobrante`
                : `${metricas.mermaTranspPct.toFixed(1)}% Desviación`}
            </span>
          </div>
        </div>
      )}

      {/* BLOQUE 3: CONSOLIDADO GENERAL (RUTA + TRANSPORTE) */}
      {vistaTab === 'resumen' && puedeVerSeccion('DASHBOARD_METRICAS_CONSOLIDADO') && filtroServicio === 'todos' && (
        <div id="bloqueMetricsConsolidado" style={{ marginBottom: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
            <h3
              style={{
                fontSize: '13.5px',
                fontWeight: 800,
                color: '#34d399',
                textTransform: 'uppercase',
                letterSpacing: '0.5px',
                margin: 0,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <i className="fa-solid fa-chart-pie"></i> CONSOLIDADO GENERAL ({nombreCortoUpper} + TRANSPORTE DE TERCEROS)
            </h3>
            <span className="badge badge-success" style={{ fontSize: '11px' }}>
              FINCAS ➔ RECEPTORÍA ➔ SILOS / COMPAÑÍAS
            </span>
          </div>

          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
            {/* 1. Total Fincas */}
            <div
              className="kpi-card glass-blue"
              onClick={() => navigate('/viajes')}
              style={{ cursor: 'pointer' }}
              title="Ver detalle de recolección en Control de Viajes"
            >
              <div className="kpi-icon-wrap">
                <i className="fa-solid fa-droplet"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">Total Recolectado</span>
                <div className="kpi-value">
                  {metricas.ltsTotalLitrosGlobal.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot">
                  {metricas.totalFincasGlobal} Fincas · {labelServicioPropio}: {metricas.ltsRutaFincas.toLocaleString()} L · Transp. Terceros: {metricas.ltsTranspFincas.toLocaleString()} L
                </span>
              </div>
            </div>

            {/* 2. Total Ingresado Silos */}
            <div
              className="kpi-card glass-emerald"
              onClick={() => navigate('/balance')}
              style={{ cursor: 'pointer' }}
              title="Ver entradas a silos en Balance de Leche"
            >
              <div className="kpi-icon-wrap">
                <i className="fa-solid fa-truck-ramp-box"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">Entradas a Silos</span>
                <div className="kpi-value">
                  {metricas.ltsTotalReceptoriaGlobal.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot">{metricas.totalPlantasGlobal} Descargas en Silos</span>
              </div>
            </div>

            {/* 3. Total en Tanque Global */}
            <div
              className="kpi-card glass-cyan"
              onClick={() => navigate('/balance')}
              style={{ background: 'rgba(6, 182, 212, 0.1)', border: '1px solid rgba(6, 182, 212, 0.25)', cursor: 'pointer' }}
              title="Ver stock y ajustes de silos en Balance de Leche"
            >
              <div className="kpi-icon-wrap" style={{ background: 'rgba(6, 182, 212, 0.18)', color: '#0891b2' }}>
                <i className="fa-solid fa-boxes-stacked"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">Total en Tanque / Silos</span>
                <div className="kpi-value" style={{ color: '#0891b2' }}>
                  {metricas.ltsTotalEnTanqueGlobal.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot" style={{ color: '#0e7490', fontWeight: 600 }}>
                  {metricas.stockInicialSilos > 0
                    ? `Inicial: ${metricas.stockInicialSilos.toLocaleString()} L · Salidas silo: ${metricas.ltsSalidasSilosDespachado.toLocaleString()} L`
                    : `Salidas desde silo: ${metricas.ltsSalidasSilosDespachado.toLocaleString()} L`}
                </span>
              </div>
            </div>

            {/* 4. Total Despachado Global */}
            <div
              className="kpi-card glass-purple"
              onClick={() => navigate('/receptoria')}
              style={{ cursor: 'pointer' }}
              title="Ver despachos realizados en Receptoría"
            >
              <div className="kpi-icon-wrap">
                <i className="fa-solid fa-truck-arrow-right"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">Total Entregado a Plantas</span>
                <div className="kpi-value">
                  {metricas.totalRecibidoQueseras.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot">
                  {metricas.despachosExternosCount} Despachos · Silo: {metricas.ltsSalidasSilosRecibido.toLocaleString()} L + Directa: {metricas.ltsTotalDirectaGlobal.toLocaleString()} L
                  {metricas.variacionQueseras !== 0 && (
                    <span style={{ display: 'block', color: metricas.variacionQueseras < 0 ? '#d97706' : '#059669', fontWeight: 700, fontSize: '11px' }}>
                      Despachado: {metricas.totalDespachadoQueserasConfirmado.toLocaleString()} L ({metricas.variacionQueseras > 0 ? '+' : ''}{metricas.variacionQueseras.toLocaleString()} L)
                    </span>
                  )}
                  {metricas.despachosEnViaCount > 0 && (
                    <span style={{ display: 'block', color: '#6366f1', fontWeight: 700, fontSize: '11px' }}>
                      En vía sin validar: {metricas.despachosEnViaCount} ({metricas.despachosEnViaLitros.toLocaleString()} L)
                    </span>
                  )}
                </span>
              </div>
            </div>

            {/* 5. Merma / Sobrante Global */}
            <div
              className="kpi-card glass-amber"
              id="cardMermaGlobal"
              onClick={() => navigate('/balance')}
              style={{ cursor: 'pointer' }}
              title="Ver detalle de mermas en Balance de Leche"
            >
              <div className="kpi-icon-wrap">
                <i className="fa-solid fa-scale-balanced"></i>
              </div>
              <div className="kpi-content">
                <span className="kpi-title">{metricas.esSobranteGlobal ? 'Sobrante Consolidado' : 'Merma Consolidada'}</span>
                <div className="kpi-value" style={{ color: metricas.esSobranteGlobal ? '#16a34a' : '#ea580c' }}>
                  {metricas.diffGlobalLitros > 0 ? '+' : metricas.diffGlobalLitros < 0 ? '-' : ''}{metricas.mermaGlobalLitros.toLocaleString()} <small>Lts</small>
                </div>
                <span className="kpi-foot">
                  {metricas.diffGlobalLitros === 0
                    ? '0.00% Cuadrado (Confirmados)'
                    : metricas.esSobranteGlobal
                    ? `+${metricas.mermaGlobalPct.toFixed(2)}% Sobrante Global`
                    : `-${metricas.mermaGlobalPct.toFixed(2)}% Merma Global Confirmada`}
                </span>
              </div>
            </div>
          </div>

          {/* BANNER DE CONCILIACIÓN GLOBAL */}
          <div
            id="kpiGlobalBalanceBanner"
            style={{
              marginTop: '10px',
              padding: '10px 16px',
              background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.08), rgba(6, 182, 212, 0.08))',
              border: '1px solid rgba(16, 185, 129, 0.25)',
              borderRadius: '10px',
              fontSize: '12.5px',
              color: '#065f46',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '8px',
            }}
          >
            <span>
              <i className="fa-solid fa-scale-balanced" style={{ color: '#059669', marginRight: '6px' }}></i>
              <strong>Balance Operativo Global:</strong> Recolectado Confirmado: {metricas.ltsTotalConfirmadoGlobal.toLocaleString()} Lts
              {metricas.ltsTotalPendienteGlobal > 0 ? ` (Pend. confirmar: ${metricas.ltsTotalPendienteGlobal.toLocaleString()} Lts)` : ''} | Entregas (Silos + Directas): {(metricas.ltsTotalReceptoriaGlobal + metricas.ltsTotalDirectaGlobal).toLocaleString()} Lts
              {metricas.variacionQueseras !== 0 ? ` | Compañías: ${metricas.variacionQueseras > 0 ? '+' : ''}${metricas.variacionQueseras.toLocaleString()} Lts` : ''}
              {metricas.ajusteFinalSiloLitros !== 0 ? ` | Ajuste Silo: ${metricas.ajusteFinalSiloLitros > 0 ? '+' : ''}${metricas.ajusteFinalSiloLitros.toLocaleString()} Lts` : ''} | Merma Total: {metricas.diffGlobalLitros > 0 ? '+' : ''}{metricas.diffGlobalLitros.toLocaleString()} Lts ({metricas.mermaGlobalPct.toFixed(2)}%)
            </span>
            <span
              className="badge"
              style={{
                background: metricas.mermaGlobalPct <= toleranciaMermaPct ? '#059669' : metricas.esSobranteGlobal ? '#059669' : '#f59e0b',
                color: 'white',
                fontWeight: 800,
                fontSize: '11px',
              }}
            >
              {metricas.mermaGlobalPct <= toleranciaMermaPct
                ? '100% Conciliado'
                : metricas.esSobranteGlobal
                ? `+${metricas.mermaGlobalPct.toFixed(1)}% Sobrante`
                : `${metricas.mermaGlobalPct.toFixed(1)}% Desviación`}
            </span>
          </div>
        </div>
      )}

      {/* BLOQUE 4: RECEPCIÓN Y VARIACIÓN EN COMPAÑÍAS (2 tarjetas sin repetir Total Despachado) */}
      {vistaTab === 'resumen' && puedeVerSeccion('DASHBOARD_METRICAS_CONSOLIDADO') && (
      <div id="bloqueMetricsCompanias" style={{ marginBottom: '24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
          <h3
            style={{
              fontSize: '13.5px',
              fontWeight: 800,
              color: '#c084fc',
              textTransform: 'uppercase',
              letterSpacing: '0.5px',
              margin: 0,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <i className="fa-solid fa-building-circle-check"></i> RECEPCIÓN Y BALANCE EN COMPAÑÍAS
          </h3>
          <span
            className="badge"
            style={{
              background: 'rgba(192, 132, 252, 0.15)',
              color: '#c084fc',
              border: '1px solid rgba(192, 132, 252, 0.3)',
              fontWeight: 700,
              fontSize: '11px',
            }}
          >
            RECEPTORÍA ➔ COMPAÑÍAS
          </span>
        </div>

        <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          <div
            className="kpi-card glass-emerald"
            onClick={() => navigate('/receptoria')}
            style={{ cursor: 'pointer' }}
            title="Ver entregas y despachos en Receptoría"
          >
            <div className="kpi-icon-wrap">
              <i className="fa-solid fa-building-circle-check"></i>
            </div>
            <div className="kpi-content">
              <span className="kpi-title">Total Recibido en Compañías</span>
              <div className="kpi-value">
                {metricas.totalRecibidoQueseras.toLocaleString()} <small>Lts</small>
              </div>
              <span className="kpi-foot">{metricas.queserasExternasCount} Compañías / Plantas · {metricas.despachosExternosCount} Despachos</span>
            </div>
          </div>

          <div
            className="kpi-card glass-green"
            id="cardVariacionCompanias"
            onClick={() => navigate('/balance')}
            style={{ cursor: 'pointer' }}
            title="Ver detalle de variación en Balance de Leche"
          >
            <div className="kpi-icon-wrap" id="iconWrapVariacionCompanias">
              <i className="fa-solid fa-scale-balanced"></i>
            </div>
            <div className="kpi-content">
              <span className="kpi-title">Balance / Variación Compañías</span>
              <div className="kpi-value">
                {metricas.variacionQueseras.toLocaleString()} <small>Lts</small>
              </div>
              <span className="kpi-foot">{metricas.variacionPct.toFixed(2)}% Variación</span>
            </div>
          </div>
        </div>
      </div>
      )}

      {/* TABLERO DE CONTROL: GRÁFICOS ANALÍTICOS (Pestaña 2) */}
      {vistaTab === 'graficos' && puedeVerSeccion('DASHBOARD_GRAFICOS') && (
        <div className="tzl-tab-crossfade">
          {/* 1. GRÁFICO ANCHO COMPLETO: TENDENCIA OPERATIVA HISTÓRICA */}
      <div className="content-card" style={{ marginBottom: '20px', padding: '20px' }}>
        <div
          className="card-head"
          style={{
            marginBottom: '14px',
            paddingBottom: '10px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <h3 className="card-title" style={{ fontSize: '15px', margin: 0, fontWeight: 800 }}>
            <i className="fa-solid fa-chart-line" style={{ color: '#6366f1', marginRight: '8px' }}></i>
            1. Análisis de Tendencia Operativa (Histórico de {cantSemanasTendencia} Semanas)
          </h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <label style={{ fontSize: '12px', fontWeight: 600, color: '#94a3b8', margin: 0 }}>
              <i className="fa-solid fa-filter"></i> Periodo:
            </label>
            <div style={{ minWidth: '210px' }}>
              <SearchableSelect
                options={[
                  { value: '4', label: 'Últimas 4 Semanas (1 Mes)' },
                  { value: '8', label: 'Últimas 8 Semanas (2 Meses)' },
                  { value: '12', label: 'Últimas 12 Semanas (3 Meses)' },
                  { value: '16', label: 'Últimas 16 Semanas (4 Meses)' },
                ]}
                value={String(cantSemanasTendencia)}
                onChange={(val) => {
                  if (val) setCantSemanasTendencia(Number(val));
                }}
                allowClear={false}
              />
            </div>
            <span
              className="badge"
              style={{
                background: 'rgba(99, 102, 241, 0.15)',
                color: '#818cf8',
                border: '1px solid rgba(99, 102, 241, 0.3)',
                fontWeight: 700,
                fontSize: '11px',
              }}
            >
              Detección Inmediata de Mermas
            </span>
          </div>
        </div>
        <div style={{ position: 'relative', height: '320px', width: '100%' }}>
          {tendenciaSemanasData.labels.length <= 1 ? (
            <Bar
              data={tendenciaSemanasData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'top' } },
                scales: { y: { beginAtZero: true } },
              }}
            />
          ) : (
            <Line
              data={tendenciaSemanasData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'top' } },
                elements: { point: { radius: 5, hoverRadius: 7 } },
                scales: { y: { beginAtZero: true } },
              }}
            />
          )}
        </div>
      </div>

      {/* GRID DE 4 GRÁFICOS (2x2) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(450px, 1fr))',
          gap: '20px',
          marginBottom: '24px',
        }}
      >
        {/* 2. DESEMPEÑO Y CARGA DE TRABAJO POR CONDUCTOR */}
        <div className="content-card" style={{ marginBottom: 0, padding: '18px' }}>
          <div
            className="card-head"
            style={{
              marginBottom: '14px',
              paddingBottom: '10px',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <h3 className="card-title" style={{ fontSize: '14.5px', margin: 0, fontWeight: 800 }}>
              <i className="fa-solid fa-user-gear" style={{ color: '#3b82f6', marginRight: '8px' }}></i>
              2. Desempeño y Carga de Trabajo por Conductor
            </h3>
            <span className="badge badge-primary" style={{ fontSize: '11px' }}>
              Litros vs. Viajes
            </span>
          </div>
          <div style={{ position: 'relative', height: '290px' }}>
            <Bar
              data={conductoresData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
              }}
            />
          </div>
        </div>

        {/* 3. SALIDAS A COMPAÑÍAS */}
        <div className="content-card" style={{ marginBottom: 0, padding: '18px' }}>
          <div
            className="card-head"
            style={{
              marginBottom: '14px',
              paddingBottom: '10px',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <h3 className="card-title" style={{ fontSize: '14.5px', margin: 0, fontWeight: 800 }}>
              <i className="fa-solid fa-building-circle-check" style={{ color: '#10b981', marginRight: '8px' }}></i>
              3. Salidas a Compañías
            </h3>
            <span className="badge badge-success" style={{ fontSize: '11px' }}>
              Destino Logístico
            </span>
          </div>
          <div
            style={{
              position: 'relative',
              height: '290px',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            <Doughnut
              data={companiasData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
              }}
            />
          </div>
        </div>

        {/* 5. CONTROL DE CALIDAD Y PÉRDIDAS (LECHE ÁCIDA POR FINCA) */}
        <div className="content-card" style={{ marginBottom: 0, padding: '18px' }}>
          <div
            className="card-head"
            style={{
              marginBottom: '14px',
              paddingBottom: '10px',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <h3 className="card-title" style={{ fontSize: '14.5px', margin: 0, fontWeight: 800 }}>
              <i className="fa-solid fa-flask-vial" style={{ color: '#f43f5e', marginRight: '8px' }}></i>
              4. Control de Calidad y Pérdidas (Leche Ácida)
            </h3>
            <span
              className="badge"
              style={{
                background: 'rgba(244, 63, 94, 0.15)',
                color: '#fb7185',
                border: '1px solid rgba(244, 63, 94, 0.3)',
                fontWeight: 700,
                fontSize: '11px',
              }}
            >
              Análisis Pareto por Finca
            </span>
          </div>
          <div style={{ position: 'relative', height: '290px' }}>
            <Bar
              data={acidaData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
              }}
            />
          </div>
        </div>
      </div>

        </div>
      )}
    </section>
  );
};

export default DashboardPage;
