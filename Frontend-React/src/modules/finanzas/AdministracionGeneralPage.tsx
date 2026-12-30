import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import {
  Scale,
  FileSpreadsheet,
  TrendingUp,
  Milk,
  Building,
  RefreshCw,
  Wallet,
  Wrench,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  CheckCircle2,
  Clock,
  SlidersHorizontal,
  Eye,
  X,
  Save,
  Layers,
} from 'lucide-react';
import { finanzasApi } from '@/api/finanzas.api';
import { MultiSemanaSelect, getCicloMonthMeta } from '@/components/common/MultiSemanaSelect';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import apiClient from '@/api/client';
import { useAuthStore } from '@/stores/authStore';
import { useEmpresaNombreCorto } from '@/hooks/useEmpresaNombreCorto';
import type { CicloSemanalDto } from '@/types';

type TabAdmin = 'resumen' | 'volumen' | 'fincas' | 'companias' | 'gastos';

interface RadiografiaData {
  cicloId?: number;
  cicloIds?: number[];
  cantidadSemanas?: number;
  codigoCiclo: string;
  fechaInicio: string;
  fechaFin: string;
  tasaBcv: number;
  tipoServicioFiltro: number;
  precioTransporteAplicadoOverride?: number | null;
  resumenPL: {
    ingresosVentasUSD: number;
    ingresosVentasBs: number;
    precioPromedioVentaUSD: number;
    ingresosVentaRutaUSD?: number;
    litrosVendidosRuta?: number;
    ingresosFleteTransporteUSD?: number;
    litrosFleteTransporte?: number;
    precioPromedioFleteUSD?: number;
    costoLecheRutaUSD: number;
    costoLecheTransporteUSD: number;
    costoLecheTotalUSD: number;
    costoLecheTotalBs: number;
    precioPromedioCompraUSD: number;
    margenBrutoUSD: number;
    margenBrutoBs: number;
    margenBrutoPct: number;
    margenBrutoPorLitroUSD: number;
    gastoNominaUSD: number;
    gastoCombustibleUSD: number;
    gastoMantenimientoUSD: number;
    gastoRepuestosUSD: number;
    gastoWhatsAppUSD?: number;
    costoMermaValorizadaUSD: number;
    totalGastosOperativosUSD: number;
    totalGastosOperativosBs: number;
    margenNetoUSD: number;
    margenNetoBs: number;
    margenNetoPct: number;
    gananciaNetaPorLitroUSD: number;
    totalCobradoCompaniasUSD: number;
    totalPagadoFincasUSD: number;
    totalPagadoPersonalUSD: number;
    totalAdelantosOtorgadosUSD: number;
    flujoCajaNetoUSD: number;
    flujoCajaNetoBs: number;
  };
  volumen: {
    litrosEntradosRuta: number;
    litrosEntradosTransporte: number;
    totalLitrosEntrados: number;
    litrosVaca: number;
    litrosBufala: number;
    litrosAcida: number;
    litrosDiferidos: number;
    stockInicialSilos: number;
    entradasSilos: number;
    salidasQueseras: number;
    entregasDirectas: number;
    ajusteFinalSilo: number;
    motivoAjusteFinalSilo?: string;
    stockFinalSilos: number;
    totalLitrosSalidos: number;
    totalLitrosRecibidosQueseras: number;
    mermaRutaLitros: number;
    mermaQueseraLitros: number;
    mermaSiloLitros: number;
    mermaTotalLitros: number;
    porcentajeMermaTotal: number;
  };
  confirmaciones?: {
    fincaReceptoriaTotal: number;
    fincaReceptoriaConfirmados: number;
    fincaReceptoriaPendientes: number;
    fincaReceptoriaLitrosPendientes: number;
    fincaCompaniaTotal: number;
    fincaCompaniaConfirmados: number;
    fincaCompaniaPendientes: number;
    fincaCompaniaLitrosPendientes: number;
    receptoriaCompaniaTotal: number;
    receptoriaCompaniaConfirmados: number;
    receptoriaCompaniaPendientes: number;
    receptoriaCompaniaLitrosPendientes: number;
    totalPendientes: number;
    totalLitrosPendientes: number;
  };
  movimientosSinConfirmar?: Array<{
    fecha: string;
    tramo: string;
    referencia: string;
    entidad: string;
    litrosEsperados: number;
    estadoActual: string;
    observacion?: string;
  }>;
  diario: Array<{
    fecha: string;
    litrosRuta: number;
    litrosTransporte: number;
    totalEntradas: number;
    salidasQueseras: number;
    netoDia: number;
  }>;
  mermasDetalle: Array<{
    fecha: string;
    tramo: string;
    referencia: string;
    entidad: string;
    litrosEsperados: number;
    litrosReales: number;
    diferenciaLitros: number;
    porcentaje: number;
    valorEstimadoUSD: number;
    observacion?: string;
  }>;
  pagosFincasResumen: {
    cantidadFincas: number;
    fincasPagadas: number;
    fincasPendientes: number;
    totalBrutoUSD: number;
    totalBrutoBs: number;
    totalAdelantosUSD: number;
    totalNetoUSD: number;
    totalNetoBs: number;
    totalPagadoUSD: number;
    totalPagadoBs: number;
    totalPendienteUSD: number;
    totalPendienteBs: number;
  };
  pagosFincas: Array<{
    fincaId: number;
    fincaNombre: string;
    propietario: string;
    tipoServicioId: number;
    tipoServicioNombre: string;
    trabajaAmbosServicios: boolean;
    litrosTotal: number;
    litrosVaca: number;
    litrosBufala: number;
    litrosAcida: number;
    litrosDiferidos: number;
    precioLitroUSD: number;
    brutoUSD: number;
    brutoBs: number;
    adelantosUSD: number;
    netoUSD: number;
    netoBs: number;
    estadoPago: string;
    fechaPago?: string;
  }>;
  cobrosCompaniasResumen: {
    cantidadCompanias: number;
    cantidadDespachos: number;
    cantidadAbonos: number;
    totalLitrosDespachados: number;
    totalLitrosRecibidos: number;
    totalFacturadoUSD: number;
    totalFacturadoBs: number;
    totalCobradoUSD: number;
    totalCobradoBs: number;
    totalPendienteUSD: number;
    totalPendienteBs: number;
    porcentajeCobranza: number;
  };
  cobrosCompanias: Array<{
    companiaId: number;
    companiaNombre: string;
    cantidadDespachos: number;
    cantidadAbonos: number;
    litrosDespachados: number;
    litrosRecibidos: number;
    variacionLitros: number;
    precioPromedioUSD: number;
    facturadoUSD: number;
    facturadoBs: number;
    cobradoUSD: number;
    cobradoBs: number;
    pendienteUSD: number;
    pendienteBs: number;
    porcentajeCobrado: number;
  }>;
  despachosIngresosDetalle?: Array<{
    id: number;
    fecha: string;
    companiaId: number;
    companiaNombre: string;
    tipoServicioId: number;
    tipoServicioNombre: string;
    tipoLeche: string;
    litrosDespachados: number;
    litrosRecibidos: number;
    precioLitroUSD: number;
    precioEsEditado: boolean;
    facturadoUSD: number;
    facturadoBs: number;
    observacion?: string;
  }>;
  abonosCompaniasDetalle: Array<{
    id: number;
    fecha: string;
    companiaId: number;
    companiaNombre: string;
    montoUSD: number;
    montoBs: number;
    tasaBcv: number;
    metodoPago?: string;
    referencia?: string;
    observaciones?: string;
  }>;
  gastosOperativos: Array<{
    categoria: string;
    fecha: string;
    referencia: string;
    concepto: string;
    entidad: string;
    montoUSD: number;
    montoBs: number;
    estado: string;
  }>;
}

const fmtUSD = (v?: number | null, dec = 2) =>
  `$${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;

const fmtBs = (v?: number | null) =>
  `Bs. ${Number(v || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtLts = (v?: number | null) =>
  `${Number(v || 0).toLocaleString('es-VE', { maximumFractionDigits: 2 })} Lts`;

const fmtFecha = (iso?: string | null) => {
  if (!iso) return '-';
  const p = String(iso).split('T')[0].split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : iso;
};

export const AdministracionGeneralPage: React.FC = () => {
  const hasBufala = useAuthStore((s) => s.hasTenantModule('MOD_LECHE_BUFALA'));
  const hasCombustible = useAuthStore((s) => s.hasTenantModule('MOD_COMBUSTIBLE'));
  const hasMantenimiento = useAuthStore((s) => s.hasTenantModule('MOD_MANTENIMIENTO'));
  const hasRepuestos = useAuthStore((s) => s.hasTenantModule('MOD_REPUESTOS'));
  const hasGastosWhatsApp = useAuthStore((s) => s.hasTenantModule('MOD_CONTROL_GASTOS'));
  const {
    nombreCorto,
    labelEntradasPropia,
    labelEntradasTerceros,
    labelServicioPropio,
    labelServicioTerceros,
  } = useEmpresaNombreCorto();

  const [tab, setTab] = useState<TabAdmin>('resumen');
  const [ciclosSeleccionados, setCiclosSeleccionados] = useState<number[]>([]);
  const [fechaDesde, setFechaDesde] = useState<string>('');
  const [fechaHasta, setFechaHasta] = useState<string>('');
  const [tipoServicio, setTipoServicio] = useState<number>(0); // 0=Todos, 1=Ruta, 2=Transporte

  // Switches opcionales de gastos operativos para Margen Neto
  const [incNomina, setIncNomina] = useState(true);
  const [incCombustible, setIncCombustible] = useState(true);
  const [incMantenimiento, setIncMantenimiento] = useState(true);
  const [incRepuestos, setIncRepuestos] = useState(true);
  const [incGastosWhatsApp, setIncGastosWhatsApp] = useState(false);
  const [incMermaValorizada, setIncMermaValorizada] = useState(false);

  // Filtros rápidos interactivos desde tarjetas internas
  const [filtroEstadoFinca, setFiltroEstadoFinca] = useState<'TODOS' | 'PAGADO' | 'PENDIENTE'>('TODOS');
  const [soloCompaniasConSaldo, setSoloCompaniasConSaldo] = useState<boolean>(false);
  const [filtroCatGasto, setFiltroCatGasto] = useState<string>('TODOS');

  // Modal Detalle de Ingresos Facturados (Despachos + Edición Precio USD + Abonos)
  const [modalIngresosOpen, setModalIngresosOpen] = useState(false);
  const [tabModalIngresos, setTabModalIngresos] = useState<'despachos' | 'abonos'>('despachos');
  const [vistaAgrupadaIngresos, setVistaAgrupadaIngresos] = useState<boolean>(true);
  const [preciosEdit, setPreciosEdit] = useState<Record<string, string>>({});
  const [guardandoPrecioKey, setGuardandoPrecioKey] = useState<string | null>(null);

  const { data: ciclos = [] } = useQuery<CicloSemanalDto[]>({
    queryKey: ['ciclos-admin-general'],
    queryFn: () => finanzasApi.getCiclos(),
  });

  // Ciclos ordenados del más reciente al más antiguo
  const ciclosOrdenados = useMemo(() => {
    return [...ciclos].sort((a, b) => {
      const da = String(a.fechaInicio || '').split('T')[0];
      const db = String(b.fechaInicio || '').split('T')[0];
      if (da !== db) return db.localeCompare(da);
      return Number(b.id) - Number(a.id);
    });
  }, [ciclos]);

  // Preseleccionar la semana abierta/activa la primera vez
  useEffect(() => {
    if (ciclosSeleccionados.length === 0 && !fechaDesde && ciclosOrdenados.length > 0) {
      const activa = ciclosOrdenados.find((c: any) => String(c.estado || '').toUpperCase() === 'ABIERTO') || ciclosOrdenados[0];
      if (activa) {
        setCiclosSeleccionados([activa.id]);
        if (activa.fechaInicio) setFechaDesde(String(activa.fechaInicio).split('T')[0]);
        if (activa.fechaFin) setFechaHasta(String(activa.fechaFin).split('T')[0]);
      }
    }
  }, [ciclosOrdenados, ciclosSeleccionados.length, fechaDesde]);

  const ciclosKey = useMemo(
    () => [...ciclosSeleccionados].sort((a, b) => a - b).join(','),
    [ciclosSeleccionados]
  );

  const { data: rad, isLoading, isError, error, refetch } = useQuery<RadiografiaData>({
    queryKey: ['admin-radiografia', ciclosKey, fechaDesde, fechaHasta, tipoServicio],
    queryFn: async () => {
      const params: Record<string, any> = { tipoServicio };
      if (ciclosSeleccionados.length === 1) {
        params.cicloId = ciclosSeleccionados[0];
      } else if (ciclosSeleccionados.length > 1) {
        params.cicloIds = ciclosKey;
      } else {
        if (fechaDesde) params.fechaInicio = fechaDesde;
        if (fechaHasta) params.fechaFin = fechaHasta;
      }
      const res = await apiClient.get<RadiografiaData>('/administracion/radiografia', { params });
      return res.data;
    },
    enabled: Boolean(ciclosSeleccionados.length > 0 || (fechaDesde && fechaHasta)),
  });

  const handleSeleccionarSemanas = (ids: number[]) => {
    const uniqueIds = Array.from(new Set(ids.filter((id) => Number(id) > 0)));
    setCiclosSeleccionados(uniqueIds);
    if (uniqueIds.length === 0) return;
    const matched = ciclos.filter((c) => uniqueIds.includes(c.id));
    if (matched.length > 0) {
      const inicios = matched
        .map((c) => String(c.fechaInicio || '').split('T')[0])
        .filter(Boolean)
        .sort();
      const fines = matched
        .map((c) => String(c.fechaFin || '').split('T')[0])
        .filter(Boolean)
        .sort();
      if (inicios.length > 0) setFechaDesde(inicios[0]);
      if (fines.length > 0) setFechaHasta(fines[fines.length - 1]);
    }
  };

  // Atajos rápidos de período (1 Sem., 2 Sem., 4 Sem., Este Mes, Mes Anterior) calculados dinámicamente desde los ciclos reales de BD
  const periodosRapidos = useMemo(() => {
    const activa = ciclosOrdenados.find((c: any) => String(c.estado || '').toUpperCase() === 'ABIERTO') || ciclosOrdenados[0];
    if (!activa) return [];

    const baseIdx = Math.max(0, ciclosOrdenados.findIndex((c) => c.id === activa.id));
    const sliceN = (n: number) => ciclosOrdenados.slice(baseIdx, baseIdx + n).map((c) => c.id);

    const metaActual = getCicloMonthMeta(activa);
    const idsMesActual = ciclosOrdenados
      .filter((c) => getCicloMonthMeta(c).key === metaActual.key)
      .map((c) => c.id);

    const prevDate = new Date(metaActual.year, metaActual.month - 1, 1);
    const prevKey = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
    const idsMesAnterior = ciclosOrdenados
      .filter((c) => getCicloMonthMeta(c).key === prevKey)
      .map((c) => c.id);

    const lista: Array<{ key: string; label: string; ids: number[]; title: string }> = [
      { key: '1s', label: '1 Sem.', ids: [activa.id], title: 'Semana activa actual' },
    ];
    const ult2 = sliceN(2);
    if (ult2.length >= 2) {
      lista.push({ key: '2s', label: '2 Sem.', ids: ult2, title: 'Últimas 2 semanas (quincena)' });
    }
    const ult4 = sliceN(4);
    if (ult4.length >= 3) {
      lista.push({ key: '4s', label: `${ult4.length} Sem.`, ids: ult4, title: `Últimas ${ult4.length} semanas` });
    }
    if (idsMesActual.length >= 2) {
      lista.push({
        key: 'mes-actual',
        label: `Mes (${metaActual.label})`,
        ids: idsMesActual,
        title: `Todas las semanas de ${metaActual.label} (${idsMesActual.length} semanas)`,
      });
    }
    if (idsMesAnterior.length >= 1) {
      const prevLabel = getCicloMonthMeta(ciclosOrdenados.find((c) => c.id === idsMesAnterior[0])!).label;
      lista.push({
        key: 'mes-ant',
        label: prevLabel,
        ids: idsMesAnterior,
        title: `Todas las semanas de ${prevLabel} (${idsMesAnterior.length} semanas)`,
      });
    }
    return lista;
  }, [ciclosOrdenados]);

  // Cálculo dinámico de Margen Neto según los switches de gastos activados por el usuario
  const calc = useMemo(() => {
    const pl = rad?.resumenPL;
    const vol = rad?.volumen;
    const tasa = rad?.tasaBcv || 0;
    if (!pl || !vol) {
      return {
        gastosSeleccionadosUSD: 0,
        gastosSeleccionadosBs: 0,
        margenNetoDinamicoUSD: 0,
        margenNetoDinamicoBs: 0,
        margenNetoDinamicoPct: 0,
        gananciaPorLitroDinamicaUSD: 0,
      };
    }

    const gastosSel =
      (incNomina ? pl.gastoNominaUSD : 0) +
      (incCombustible && hasCombustible ? pl.gastoCombustibleUSD : 0) +
      (incMantenimiento && hasMantenimiento ? pl.gastoMantenimientoUSD : 0) +
      (incRepuestos && hasRepuestos ? pl.gastoRepuestosUSD : 0) +
      (incGastosWhatsApp && hasGastosWhatsApp ? Number(pl.gastoWhatsAppUSD || 0) : 0) +
      (incMermaValorizada ? pl.costoMermaValorizadaUSD : 0);

    const netoUSD = pl.margenBrutoUSD - gastosSel;
    const netoPct = pl.ingresosVentasUSD > 0 ? (netoUSD / pl.ingresosVentasUSD) * 100 : 0;
    const porLitro = vol.totalLitrosEntrados > 0 ? netoUSD / vol.totalLitrosEntrados : 0;

    return {
      gastosSeleccionadosUSD: gastosSel,
      gastosSeleccionadosBs: gastosSel * tasa,
      margenNetoDinamicoUSD: netoUSD,
      margenNetoDinamicoBs: netoUSD * tasa,
      margenNetoDinamicoPct: netoPct,
      gananciaPorLitroDinamicaUSD: porLitro,
    };
  }, [rad, incNomina, incCombustible, incMantenimiento, incRepuestos, incGastosWhatsApp, incMermaValorizada, hasCombustible, hasMantenimiento, hasRepuestos, hasGastosWhatsApp]);

  const exportarExcelCompleto = () => {
    if (!rad) {
      toast.error('No hay datos cargados para exportar.');
      return;
    }
    const wb = XLSX.utils.book_new();
    const pl = rad.resumenPL;
    const vol = rad.volumen;

    // Hoja 1: Resumen P&L y Rentabilidad
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet([
        { Concepto: 'Período', Valor_USD: rad.codigoCiclo, Valor_Bs: `${fmtFecha(rad.fechaInicio)} al ${fmtFecha(rad.fechaFin)}`, Detalle: `Tasa BCV: ${rad.tasaBcv}` },
        { Concepto: 'Ingresos Facturados (Compañías)', Valor_USD: pl.ingresosVentasUSD, Valor_Bs: pl.ingresosVentasBs, Detalle: `${vol.totalLitrosRecibidosQueseras} Lts @ $${pl.precioPromedioVentaUSD}` },
        { Concepto: 'Costo Leche Recolección Ruta', Valor_USD: pl.costoLecheRutaUSD, Valor_Bs: +(pl.costoLecheRutaUSD * rad.tasaBcv).toFixed(2), Detalle: `${vol.litrosEntradosRuta} Lts` },
        { Concepto: 'Costo Leche Transporte', Valor_USD: pl.costoLecheTransporteUSD, Valor_Bs: +(pl.costoLecheTransporteUSD * rad.tasaBcv).toFixed(2), Detalle: `${vol.litrosEntradosTransporte} Lts` },
        { Concepto: 'Costo Total Leche Fincas', Valor_USD: pl.costoLecheTotalUSD, Valor_Bs: pl.costoLecheTotalBs, Detalle: `${vol.totalLitrosEntrados} Lts @ $${pl.precioPromedioCompraUSD}` },
        { Concepto: 'MARGEN BRUTO', Valor_USD: pl.margenBrutoUSD, Valor_Bs: pl.margenBrutoBs, Detalle: `${pl.margenBrutoPct}% ($${pl.margenBrutoPorLitroUSD}/Lt)` },
        { Concepto: 'Gasto Nómina / Personal', Valor_USD: pl.gastoNominaUSD, Valor_Bs: +(pl.gastoNominaUSD * rad.tasaBcv).toFixed(2), Detalle: incNomina ? 'Incluido' : 'Excluido' },
        { Concepto: 'Gasto Combustible', Valor_USD: pl.gastoCombustibleUSD, Valor_Bs: +(pl.gastoCombustibleUSD * rad.tasaBcv).toFixed(2), Detalle: incCombustible ? 'Incluido' : 'Excluido' },
        { Concepto: 'Gasto Mantenimiento', Valor_USD: pl.gastoMantenimientoUSD, Valor_Bs: +(pl.gastoMantenimientoUSD * rad.tasaBcv).toFixed(2), Detalle: incMantenimiento ? 'Incluido' : 'Excluido' },
        { Concepto: 'Gasto Repuestos', Valor_USD: pl.gastoRepuestosUSD, Valor_Bs: +(pl.gastoRepuestosUSD * rad.tasaBcv).toFixed(2), Detalle: incRepuestos ? 'Incluido' : 'Excluido' },
        { Concepto: 'Merma Valorizada', Valor_USD: pl.costoMermaValorizadaUSD, Valor_Bs: +(pl.costoMermaValorizadaUSD * rad.tasaBcv).toFixed(2), Detalle: `${vol.mermaTotalLitros} Lts (${vol.porcentajeMermaTotal}%)` },
        { Concepto: 'MARGEN NETO / RENTABILIDAD TOTAL', Valor_USD: +calc.margenNetoDinamicoUSD.toFixed(2), Valor_Bs: +calc.margenNetoDinamicoBs.toFixed(2), Detalle: `${calc.margenNetoDinamicoPct.toFixed(2)}% ($${calc.gananciaPorLitroDinamicaUSD.toFixed(4)}/Lt)` },
        { Concepto: 'Flujo de Caja Real (Cobrado - Pagado)', Valor_USD: pl.flujoCajaNetoUSD, Valor_Bs: pl.flujoCajaNetoBs, Detalle: `Cobrado $${pl.totalCobradoCompaniasUSD} | Pagado Fincas $${pl.totalPagadoFincasUSD}` },
      ]),
      '1_Resumen_PL'
    );

    // Hoja 2: Entradas y Salidas Diarias
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        rad.diario.map((d) => ({
          Fecha: fmtFecha(d.fecha),
          [`Entradas_${nombreCorto.replace(/\s+/g, '_')}_Lts`]: d.litrosRuta,
          Entradas_Transporte_Terceros_Lts: d.litrosTransporte,
          Total_Entradas_Lts: d.totalEntradas,
          Salidas_Companias_Lts: d.salidasQueseras,
          Neto_Dia_Lts: d.netoDia,
        }))
      ),
      '2_Entradas_Salidas'
    );

    // Hoja 3: Mermas
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        rad.mermasDetalle.map((m) => ({
          Fecha: fmtFecha(m.fecha),
          Tramo: m.tramo,
          Referencia: m.referencia,
          Entidad: m.entidad,
          Esperado_Lts: m.litrosEsperados,
          Real_Lts: m.litrosReales,
          Diferencia_Lts: m.diferenciaLitros,
          Porcentaje: `${m.porcentaje}%`,
          Valor_USD: m.valorEstimadoUSD,
          Observacion: m.observacion || '',
        }))
      ),
      '3_Mermas'
    );

    // Hoja 4: Pagos Fincas
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        rad.pagosFincas.map((f) => ({
          Finca: f.fincaNombre,
          Propietario: f.propietario,
          Servicio: f.trabajaAmbosServicios ? `${f.tipoServicioNombre} (Dual)` : f.tipoServicioNombre,
          Litros: f.litrosTotal,
          Precio_USD: f.precioLitroUSD,
          Bruto_USD: f.brutoUSD,
          Adelantos_USD: f.adelantosUSD,
          Neto_USD: f.netoUSD,
          Neto_Bs: f.netoBs,
          Estado: f.estadoPago,
        }))
      ),
      '4_Pagos_Fincas'
    );

    // Hoja 5: Cobros Compañías
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        rad.cobrosCompanias.map((c) => ({
          Compania: c.companiaNombre,
          Despachos: c.cantidadDespachos,
          Despachado_Lts: c.litrosDespachados,
          Recibido_Lts: c.litrosRecibidos,
          Precio_Prom_USD: c.precioPromedioUSD,
          Facturado_USD: c.facturadoUSD,
          Cobrado_USD: c.cobradoUSD,
          Pendiente_USD: c.pendienteUSD,
          Pendiente_Bs: c.pendienteBs,
          Cobranza_Pct: `${c.porcentajeCobrado}%`,
        }))
      ),
      '5_Cobros_Companias'
    );

    // Hoja 6: Gastos Operativos
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        rad.gastosOperativos.map((g) => ({
          Categoria: g.categoria,
          Fecha: fmtFecha(g.fecha),
          Referencia: g.referencia,
          Concepto: g.concepto,
          Entidad: g.entidad,
          Monto_USD: g.montoUSD,
          Monto_Bs: g.montoBs,
          Estado: g.estado,
        }))
      ),
      '6_Gastos_Operativos'
    );

    const sufijoSemanas = ciclosSeleccionados.length > 1 ? `${ciclosSeleccionados.length}Sem_` : '';
    XLSX.writeFile(wb, `Radiografia_Administracion_${sufijoSemanas}${fechaDesde || 'ciclo'}_${fechaHasta || ''}.xlsx`);
    toast.success('Excel multi-hoja exportado correctamente (6 hojas).');
  };

  // Columnas DataTables
  const colDiario: ColumnDef<any>[] = [
    { accessorKey: 'fecha', header: 'Fecha', sortable: true, cell: (r) => <span className="font-bold text-slate-800">{fmtFecha(r.fecha)}</span> },
    { accessorKey: 'litrosRuta', header: labelEntradasPropia, sortable: true, className: 'text-right', cell: (r) => <span className="font-mono text-sky-700 font-semibold">{fmtLts(r.litrosRuta)}</span> },
    { accessorKey: 'litrosTransporte', header: labelEntradasTerceros, sortable: true, className: 'text-right', cell: (r) => <span className="font-mono text-purple-700 font-semibold">{fmtLts(r.litrosTransporte)}</span> },
    { accessorKey: 'totalEntradas', header: 'Total Entradas', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono font-black text-slate-900">{fmtLts(r.totalEntradas)}</span> },
    { accessorKey: 'salidasQueseras', header: 'Salidas Compañías', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono font-bold text-emerald-700">{fmtLts(r.salidasQueseras)}</span> },
    {
      accessorKey: 'netoDia',
      header: 'Neto Día',
      sortable: true,
      className: 'text-right',
      cell: (r) => (
        <span className={`font-mono font-extrabold ${r.netoDia >= 0 ? 'text-blue-700' : 'text-amber-700'}`}>
          {r.netoDia > 0 ? '+' : ''}{fmtLts(r.netoDia)}
        </span>
      ),
    },
  ];

  const colMermas: ColumnDef<any>[] = [
    { accessorKey: 'fecha', header: 'Fecha', sortable: true, cell: (r) => <span className="font-semibold">{fmtFecha(r.fecha)}</span> },
    {
      accessorKey: 'tramo',
      header: 'Tramo',
      sortable: true,
      cell: (r) => (
        <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200">
          {r.tramo}
        </span>
      ),
    },
    { accessorKey: 'referencia', header: 'Referencia', sortable: true, cell: (r) => <span className="font-bold text-slate-800">{r.referencia}</span> },
    { accessorKey: 'entidad', header: 'Entidad / Responsable', sortable: true },
    { accessorKey: 'litrosEsperados', header: 'Esperado', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono">{fmtLts(r.litrosEsperados)}</span> },
    { accessorKey: 'litrosReales', header: 'Real', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono">{fmtLts(r.litrosReales)}</span> },
    {
      accessorKey: 'diferenciaLitros',
      header: 'Diferencia',
      sortable: true,
      className: 'text-right',
      cell: (r) => (
        <span className={`font-mono font-black ${r.diferenciaLitros < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
          {r.diferenciaLitros > 0 ? '+' : ''}{fmtLts(r.diferenciaLitros)} ({r.porcentaje}%)
        </span>
      ),
    },
    { accessorKey: 'valorEstimadoUSD', header: 'Impacto USD', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono font-bold text-rose-700">{fmtUSD(r.valorEstimadoUSD)}</span> },
    { accessorKey: 'observacion', header: 'Observación', cell: (r) => <span className="text-[11px] text-slate-500">{r.observacion || '-'}</span> },
  ];

  const colSinConfirmar: ColumnDef<any>[] = [
    { accessorKey: 'fecha', header: 'Fecha', sortable: true, cell: (r) => <span className="font-semibold">{fmtFecha(r.fecha)}</span> },
    {
      accessorKey: 'tramo',
      header: 'Tramo',
      sortable: true,
      cell: (r) => (
        <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200">
          {r.tramo}
        </span>
      ),
    },
    { accessorKey: 'referencia', header: 'Referencia', sortable: true, cell: (r) => <span className="font-bold text-slate-800">{r.referencia}</span> },
    { accessorKey: 'entidad', header: 'Chofer / Compañía', sortable: true },
    { accessorKey: 'litrosEsperados', header: 'Litros Sin Confirmar', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono font-bold text-amber-800">{fmtLts(r.litrosEsperados)}</span> },
    {
      accessorKey: 'estadoActual',
      header: 'Estado',
      sortable: true,
      cell: (r) => (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200">
          {r.estadoActual}
        </span>
      ),
    },
    { accessorKey: 'observacion', header: 'Detalle', cell: (r) => <span className="text-[11px] text-slate-500">{r.observacion || '-'}</span> },
  ];

  const colFincas: ColumnDef<any>[] = [
    {
      accessorKey: 'fincaNombre',
      header: 'Finca / Productor',
      sortable: true,
      cell: (r) => (
        <div>
          <div className="font-extrabold text-slate-800 text-xs">{r.fincaNombre}</div>
          <div className="text-[11px] text-slate-500">{r.propietario}</div>
        </div>
      ),
    },
    {
      accessorKey: 'tipoServicioNombre',
      header: 'Servicio',
      sortable: true,
      cell: (r) => (
        <div className="flex items-center gap-1 flex-wrap">
          <span
            className={`px-2 py-0.5 rounded text-[10px] font-extrabold border ${
              r.tipoServicioId === 2
                ? 'bg-purple-50 text-purple-800 border-purple-200'
                : 'bg-sky-50 text-sky-800 border-sky-200'
            }`}
          >
            {r.tipoServicioNombre}
          </span>
          {r.trabajaAmbosServicios && (
            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
              DUAL
            </span>
          )}
        </div>
      ),
    },
    { accessorKey: 'litrosTotal', header: 'Litros', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono font-bold">{fmtLts(r.litrosTotal)}</span> },
    { accessorKey: 'precioLitroUSD', header: 'Precio/Lt', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono text-slate-600">{fmtUSD(r.precioLitroUSD, 4)}</span> },
    { accessorKey: 'brutoUSD', header: 'Bruto USD', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono font-bold text-slate-800">{fmtUSD(r.brutoUSD)}</span> },
    { accessorKey: 'adelantosUSD', header: 'Adelantos', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono text-amber-700">{r.adelantosUSD > 0 ? `-${fmtUSD(r.adelantosUSD)}` : '$0.00'}</span> },
    {
      accessorKey: 'netoUSD',
      header: 'Neto USD / Bs',
      sortable: true,
      className: 'text-right',
      cell: (r) => (
        <div>
          <div className="font-mono font-black text-blue-900">{fmtUSD(r.netoUSD)}</div>
          <div className="font-mono text-[10.5px] text-slate-500">{fmtBs(r.netoBs)}</div>
        </div>
      ),
    },
    {
      accessorKey: 'estadoPago',
      header: 'Estado',
      sortable: true,
      className: 'text-center',
      cell: (r) =>
        r.estadoPago === 'PAGADO' ? (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="w-3 h-3" /> PAGADO
          </span>
        ) : r.estadoPago === 'PARCIAL' ? (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-50 text-sky-700 border border-sky-200">
            <Clock className="w-3 h-3" /> PARCIAL
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-700 border border-amber-200">
            <Clock className="w-3 h-3" /> PENDIENTE
          </span>
        ),
    },
  ];

  const colCompanias: ColumnDef<any>[] = [
    { accessorKey: 'companiaNombre', header: 'Compañía', sortable: true, cell: (r) => <span className="font-extrabold text-slate-800">{r.companiaNombre}</span> },
    { accessorKey: 'cantidadDespachos', header: 'Despachos', sortable: true, className: 'text-center' },
    { accessorKey: 'litrosDespachados', header: 'Despachado', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono">{fmtLts(r.litrosDespachados)}</span> },
    { accessorKey: 'litrosRecibidos', header: 'Recibido', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono font-bold text-slate-800">{fmtLts(r.litrosRecibidos)}</span> },
    { accessorKey: 'precioPromedioUSD', header: 'Precio/Lt', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono">{fmtUSD(r.precioPromedioUSD, 4)}</span> },
    {
      accessorKey: 'facturadoUSD',
      header: 'Facturado',
      sortable: true,
      className: 'text-right',
      cell: (r) => (
        <div>
          <div className="font-mono font-black text-blue-900">{fmtUSD(r.facturadoUSD)}</div>
          <div className="font-mono text-[10.5px] text-slate-500">{fmtBs(r.facturadoBs)}</div>
        </div>
      ),
    },
    {
      accessorKey: 'cobradoUSD',
      header: 'Cobrado',
      sortable: true,
      className: 'text-right',
      cell: (r) => (
        <div>
          <div className="font-mono font-bold text-emerald-700">{fmtUSD(r.cobradoUSD)}</div>
          <div className="font-mono text-[10.5px] text-slate-500">{r.porcentajeCobrado}%</div>
        </div>
      ),
    },
    {
      accessorKey: 'pendienteUSD',
      header: 'Por Cobrar',
      sortable: true,
      className: 'text-right',
      cell: (r) => (
        <div>
          <div className={`font-mono font-black ${r.pendienteUSD > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{fmtUSD(r.pendienteUSD)}</div>
          <div className="font-mono text-[10.5px] text-slate-500">{fmtBs(r.pendienteBs)}</div>
        </div>
      ),
    },
  ];

  const colAbonos: ColumnDef<any>[] = [
    { accessorKey: 'fecha', header: 'Fecha', sortable: true, cell: (r) => fmtFecha(r.fecha) },
    { accessorKey: 'companiaNombre', header: 'Compañía', sortable: true, cell: (r) => <span className="font-bold">{r.companiaNombre}</span> },
    { accessorKey: 'metodoPago', header: 'Método', cell: (r) => r.metodoPago || '-' },
    { accessorKey: 'referencia', header: 'Referencia', cell: (r) => <span className="font-mono text-xs">{r.referencia || '-'}</span> },
    { accessorKey: 'montoUSD', header: 'Monto USD', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono font-black text-emerald-700">{fmtUSD(r.montoUSD)}</span> },
    { accessorKey: 'montoBs', header: 'Monto Bs', sortable: true, className: 'text-right', cell: (r) => <span className="font-mono text-slate-600">{fmtBs(r.montoBs)}</span> },
    { accessorKey: 'observaciones', header: 'Observación', cell: (r) => <span className="text-[11px] text-slate-500">{r.observaciones || '-'}</span> },
  ];

  const ingresosAgrupados = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        sampleDespachoId: number;
        companiaId: number;
        companiaNombre: string;
        tipoServicioId: number;
        tipoServicioNombre: string;
        tipoLeche: string;
        cantidadDespachos: number;
        litrosRecibidos: number;
        precioLitroUSD: number;
        facturadoUSD: number;
      }
    >();
    for (const d of rad?.despachosIngresosDetalle || []) {
      const tl = String(d.tipoLeche || 'VACA').toUpperCase();
      const key = `${d.companiaId}_${tl}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          key,
          sampleDespachoId: d.id,
          companiaId: d.companiaId,
          companiaNombre: d.companiaNombre,
          tipoServicioId: d.tipoServicioId,
          tipoServicioNombre: d.tipoServicioNombre,
          tipoLeche: tl,
          cantidadDespachos: 1,
          litrosRecibidos: Number(d.litrosRecibidos || 0),
          precioLitroUSD: Number(d.precioLitroUSD || 0),
          facturadoUSD: Number(d.facturadoUSD || 0),
        });
      } else {
        existing.cantidadDespachos += 1;
        existing.litrosRecibidos += Number(d.litrosRecibidos || 0);
        existing.facturadoUSD += Number(d.facturadoUSD || 0);
        existing.precioLitroUSD =
          existing.litrosRecibidos > 0
            ? Number((existing.facturadoUSD / existing.litrosRecibidos).toFixed(4))
            : existing.precioLitroUSD;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.litrosRecibidos - a.litrosRecibidos);
  }, [rad?.despachosIngresosDetalle]);

  const handleGuardarPrecioGrupoOItem = async (
    editKey: string,
    despachoId: number,
    precioActual: number,
    aplicarEnCiclo: boolean,
    label: string
  ) => {
    const rawStr = preciosEdit[editKey] ?? String(precioActual ?? 0);
    const parsed = parseFloat(rawStr.replace(',', '.'));
    if (isNaN(parsed) || parsed < 0) {
      toast.error('Ingresa un precio USD/L válido (mayor o igual a 0).');
      return;
    }
    setGuardandoPrecioKey(editKey);
    try {
      const { data: resp } = await apiClient.put(`/administracion/despachos/${despachoId}/precio`, {
        precioLitroUSD: parsed,
        aplicarATodosEnCiclo: aplicarEnCiclo,
        cicloIds: aplicarEnCiclo && ciclosSeleccionados.length > 1 ? ciclosSeleccionados : undefined,
      });
      toast.success(
        resp?.afectados > 1
          ? `Precio actualizado a ${fmtUSD(parsed, 4)}/L en ${resp.afectados} despachos de ${label}.`
          : `Precio actualizado a ${fmtUSD(parsed, 4)}/L (${label}).`
      );
      setPreciosEdit((prev) => {
        const next = { ...prev };
        delete next[editKey];
        return next;
      });
      await refetch();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Error al actualizar el precio.');
    } finally {
      setGuardandoPrecioKey(null);
    }
  };

  const despachosSinPrecioCount = useMemo(
    () => (rad?.despachosIngresosDetalle || []).filter((d) => Number(d.precioLitroUSD || 0) <= 0).length,
    [rad?.despachosIngresosDetalle]
  );

  const renderBadgeTipoLeche = (tipoLeche?: string) => {
    const tl = String(tipoLeche || 'VACA').toUpperCase();
    const cls =
      tl === 'BUFALA'
        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
        : tl === 'ACIDA'
          ? 'bg-rose-50 text-rose-700 border-rose-200'
          : 'bg-emerald-50 text-emerald-800 border-emerald-200';
    return <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold border ${cls}`}>{tl}</span>;
  };

  const renderEditorPrecio = (
    editKey: string,
    despachoId: number,
    precioActual: number,
    aplicarEnCiclo: boolean,
    label: string
  ) => {
    const valStr = preciosEdit[editKey] !== undefined ? preciosEdit[editKey] : Number(precioActual || 0).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    const numActual = parseFloat(valStr.replace(',', '.'));
    const cambioPendiente = !isNaN(numActual) && Math.abs(numActual - Number(precioActual || 0)) > 0.00001;
    const esCero = Number(precioActual || 0) <= 0;
    const guardando = guardandoPrecioKey === editKey;
    return (
      <div className="inline-flex items-center justify-end gap-1.5">
        <div className="relative">
          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400 pointer-events-none">$</span>
          <input
            type="number"
            step="0.0001"
            min="0"
            value={valStr}
            onChange={(e) => setPreciosEdit((prev) => ({ ...prev, [editKey]: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleGuardarPrecioGrupoOItem(editKey, despachoId, precioActual, aplicarEnCiclo, label);
            }}
            style={{ borderRadius: '8px', paddingLeft: '18px', paddingRight: '8px', height: '30px', width: '92px' }}
            className={`text-right font-mono text-xs font-bold border focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
              esCero
                ? 'bg-amber-50 border-amber-400 text-amber-900'
                : cambioPendiente
                  ? 'bg-blue-50 border-blue-500 text-blue-900'
                  : 'bg-white border-slate-300 text-slate-800'
            }`}
          />
        </div>
        {(cambioPendiente || esCero) && (
          <button
            type="button"
            disabled={guardando}
            onClick={() => handleGuardarPrecioGrupoOItem(editKey, despachoId, precioActual, aplicarEnCiclo, label)}
            style={{ borderRadius: '8px', height: '30px' }}
            className="px-2.5 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer border-0 bg-blue-600 hover:bg-blue-700 text-white shadow-xs"
            title="Guardar precio USD/L"
          >
            <Save className="w-3 h-3" />
            {guardando ? '...' : 'Guardar'}
          </button>
        )}
      </div>
    );
  };

  const colIngresosAgrupados: ColumnDef<any>[] = [
    {
      accessorKey: 'companiaNombre',
      header: 'Compañía Destino',
      sortable: true,
      cell: (r) => (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-extrabold text-slate-800 text-xs">{r.companiaNombre}</span>
          <span
            className={`px-1.5 py-0.5 rounded text-[9.5px] font-extrabold border ${
              r.tipoServicioId === 2
                ? 'bg-purple-50 text-purple-800 border-purple-200'
                : 'bg-sky-50 text-sky-800 border-sky-200'
            }`}
          >
            {r.tipoServicioNombre || 'RUTA'}
          </span>
        </div>
      ),
    },
    {
      accessorKey: 'tipoLeche',
      header: 'Tipo Leche',
      sortable: true,
      className: 'text-center',
      cell: (r) => renderBadgeTipoLeche(r.tipoLeche),
    },
    {
      accessorKey: 'cantidadDespachos',
      header: 'Viajes',
      sortable: true,
      className: 'text-center',
      cell: (r) => <span className="font-mono text-xs font-bold text-slate-600">{r.cantidadDespachos}</span>,
    },
    {
      accessorKey: 'litrosRecibidos',
      header: 'Litros',
      sortable: true,
      className: 'text-right',
      cell: (r) => <span className="font-mono font-bold text-slate-800">{fmtLts(r.litrosRecibidos)}</span>,
    },
    {
      accessorKey: 'precioLitroUSD',
      header: 'Precio USD/L',
      sortable: true,
      className: 'text-right',
      cell: (r) => renderEditorPrecio(r.key, r.sampleDespachoId, r.precioLitroUSD, true, `${r.companiaNombre} (${r.tipoLeche})`),
    },
    {
      accessorKey: 'facturadoUSD',
      header: 'Subtotal USD',
      sortable: true,
      className: 'text-right',
      cell: (r) => {
        const valStr = preciosEdit[r.key];
        const precioCalc = valStr !== undefined ? parseFloat(valStr.replace(',', '.')) : Number(r.precioLitroUSD || 0);
        const subtotal = !isNaN(precioCalc) ? Number(r.litrosRecibidos || 0) * precioCalc : Number(r.facturadoUSD || 0);
        return (
          <span className={`font-mono font-black ${subtotal <= 0 ? 'text-amber-700' : 'text-blue-900'}`}>
            {fmtUSD(subtotal)}
          </span>
        );
      },
    },
  ];

  const colDespachosIngresos: ColumnDef<any>[] = [
    {
      accessorKey: 'fecha',
      header: 'Fecha',
      sortable: true,
      cell: (r) => <span className="font-semibold text-xs whitespace-nowrap">{fmtFecha(r.fecha)}</span>,
    },
    {
      accessorKey: 'companiaNombre',
      header: 'Compañía Destino',
      sortable: true,
      cell: (r) => (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-extrabold text-slate-800 text-xs">{r.companiaNombre}</span>
          <span
            className={`px-1.5 py-0.5 rounded text-[9.5px] font-extrabold border ${
              r.tipoServicioId === 2
                ? 'bg-purple-50 text-purple-800 border-purple-200'
                : 'bg-sky-50 text-sky-800 border-sky-200'
            }`}
          >
            {r.tipoServicioNombre || 'RUTA'}
          </span>
        </div>
      ),
    },
    {
      accessorKey: 'tipoLeche',
      header: 'Tipo Leche',
      sortable: true,
      className: 'text-center',
      cell: (r) => renderBadgeTipoLeche(r.tipoLeche),
    },
    {
      accessorKey: 'litrosRecibidos',
      header: 'Litros',
      sortable: true,
      className: 'text-right',
      cell: (r) => <span className="font-mono font-bold text-slate-800">{fmtLts(r.litrosRecibidos)}</span>,
    },
    {
      accessorKey: 'precioLitroUSD',
      header: 'Precio USD/L',
      sortable: true,
      className: 'text-right',
      cell: (r) => renderEditorPrecio(`d_${r.id}`, r.id, r.precioLitroUSD, false, `Despacho #${r.id}`),
    },
    {
      accessorKey: 'facturadoUSD',
      header: 'Subtotal USD',
      sortable: true,
      className: 'text-right',
      cell: (r) => {
        const valStr = preciosEdit[`d_${r.id}`];
        const precioCalc = valStr !== undefined ? parseFloat(valStr.replace(',', '.')) : Number(r.precioLitroUSD || 0);
        const subtotal = !isNaN(precioCalc) ? Number(r.litrosRecibidos || 0) * precioCalc : Number(r.facturadoUSD || 0);
        return (
          <span className={`font-mono font-black ${subtotal <= 0 ? 'text-amber-700' : 'text-blue-900'}`}>
            {fmtUSD(subtotal)}
          </span>
        );
      },
    },
  ];

  const colGastos: ColumnDef<any>[] = [
    {
      accessorKey: 'categoria',
      header: 'Categoría',
      sortable: true,
      cell: (r) => {
        const badgeColor: Record<string, string> = {
          NOMINA: 'bg-blue-50 text-blue-800 border-blue-200',
          COMBUSTIBLE: 'bg-amber-50 text-amber-800 border-amber-200',
          MANTENIMIENTO: 'bg-rose-50 text-rose-800 border-rose-200',
          REPUESTOS: 'bg-purple-50 text-purple-800 border-purple-200',
          WHATSAPP: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        };
        return (
          <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold border ${badgeColor[r.categoria] || 'bg-slate-50 text-slate-700'}`}>
            {r.categoria}
          </span>
        );
      },
    },
    { accessorKey: 'fecha', header: 'Fecha', sortable: true, cell: (r) => fmtFecha(r.fecha) },
    { accessorKey: 'referencia', header: 'Ref.', sortable: true, cell: (r) => <span className="font-bold">{r.referencia}</span> },
    { accessorKey: 'entidad', header: 'Responsable / Camión', sortable: true },
    { accessorKey: 'concepto', header: 'Concepto' },
    {
      accessorKey: 'montoUSD',
      header: 'Monto USD / Bs',
      sortable: true,
      className: 'text-right',
      cell: (r) => (
        <div>
          <div className="font-mono font-black text-rose-700">{fmtUSD(r.montoUSD)}</div>
          <div className="font-mono text-[10.5px] text-slate-500">{fmtBs(r.montoBs)}</div>
        </div>
      ),
    },
    { accessorKey: 'estado', header: 'Estado', className: 'text-center' },
  ];

  const pl = rad?.resumenPL;
  const vol = rad?.volumen;
  const tasaBcv = rad?.tasaBcv || 0;

  const pagosFincasFiltrados = useMemo(() => {
    const lista = rad?.pagosFincas || [];
    if (filtroEstadoFinca === 'TODOS') return lista;
    if (filtroEstadoFinca === 'PENDIENTE') {
      return lista.filter((f) => {
        const est = (f.estadoPago || '').toUpperCase();
        return est === 'PENDIENTE' || est === 'PARCIAL';
      });
    }
    return lista.filter((f) => (f.estadoPago || '').toUpperCase() === filtroEstadoFinca);
  }, [rad?.pagosFincas, filtroEstadoFinca]);

  const cobrosCompaniasFiltrados = useMemo(() => {
    const lista = rad?.cobrosCompanias || [];
    if (!soloCompaniasConSaldo) return lista;
    return lista.filter((c) => Number(c.pendienteUSD || 0) > 0.01);
  }, [rad?.cobrosCompanias, soloCompaniasConSaldo]);

  const gastosFiltrados = useMemo(() => {
    const lista = rad?.gastosOperativos || [];
    if (filtroCatGasto === 'TODOS') return lista;
    return lista.filter((g) => (g.categoria || '').toUpperCase() === filtroCatGasto);
  }, [rad?.gastosOperativos, filtroCatGasto]);

  const cicloActivoRef = useMemo(
    () => ciclosOrdenados.find((c: any) => String(c.estado || '').toUpperCase() === 'ABIERTO') || ciclosOrdenados[0],
    [ciclosOrdenados]
  );

  const hayFiltrosActivos =
    tipoServicio !== 0 ||
    (cicloActivoRef && (ciclosSeleccionados.length !== 1 || ciclosSeleccionados[0] !== cicloActivoRef.id));

  const limpiarFiltros = () => {
    setTipoServicio(0);
    setFiltroEstadoFinca('TODOS');
    setSoloCompaniasConSaldo(false);
    setFiltroCatGasto('TODOS');
    if (cicloActivoRef) {
      setCiclosSeleccionados([cicloActivoRef.id]);
      if (cicloActivoRef.fechaInicio) setFechaDesde(String(cicloActivoRef.fechaInicio).split('T')[0]);
      if (cicloActivoRef.fechaFin) setFechaHasta(String(cicloActivoRef.fechaFin).split('T')[0]);
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. CABECERA COMPACTA LIMPIA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-black text-slate-900 flex items-center gap-2 m-0">
              <Scale className="w-5 h-5 text-emerald-600" />
              Administración General
            </h1>
            {tasaBcv > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-extrabold font-mono">
                BCV: Bs. {tasaBcv.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
              </span>
            )}
            {rad && ((rad.cantidadSemanas || 0) > 1 || ciclosSeleccionados.length > 1 || ciclosSeleccionados.length === 0) && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-blue-800 text-[11px] font-extrabold">
                <Layers className="w-3 h-3 text-blue-600" />
                {rad.codigoCiclo} · {fmtFecha(rad.fechaInicio)} al {fmtFecha(rad.fechaFin)}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5 mb-0">
            Rentabilidad P&amp;L, balance de silos, mermas, pagos a fincas, cobros y gastos operativos (USD / Bs).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => refetch()}
            className="btn btn-outline text-xs font-bold h-9 px-3 flex items-center gap-1.5 border border-slate-300 bg-white rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isLoading ? 'animate-spin' : ''}`} /> Recalcular
          </button>
          <button
            type="button"
            onClick={exportarExcelCompleto}
            className="btn text-xs font-bold h-9 px-3.5 flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg shadow-xs cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" /> Exportar Excel (6 Hojas)
          </button>
        </div>
      </div>

      {/* 2. BARRA DE FILTROS + SELECTOR MULTI-SEMANA / MES */}
      <div className="p-3 bg-white rounded-xl shadow-xs border border-slate-200 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-[265px]">
              <MultiSemanaSelect
                ciclos={ciclos}
                selectedIds={ciclosSeleccionados}
                onChange={handleSeleccionarSemanas}
                fechaDesde={fechaDesde}
                fechaHasta={fechaHasta}
              />
            </div>

            <input
              type="date"
              value={fechaDesde}
              onChange={(e) => {
                setCiclosSeleccionados([]);
                setFechaDesde(e.target.value);
              }}
              className="form-input text-xs h-9 rounded-lg border border-slate-300 font-semibold px-2 w-[132px]"
            />
            <span className="text-xs text-slate-400 font-bold">a</span>
            <input
              type="date"
              value={fechaHasta}
              onChange={(e) => {
                setCiclosSeleccionados([]);
                setFechaHasta(e.target.value);
              }}
              className="form-input text-xs h-9 rounded-lg border border-slate-300 font-semibold px-2 w-[132px]"
            />

            <div className="filter-pills-bar" style={{ padding: '2px', gap: '2px' }}>
              {[
                { id: 0, label: 'Todos' },
                { id: 1, label: labelServicioPropio },
                { id: 2, label: labelServicioTerceros },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`filter-pill ${tipoServicio === s.id ? 'active' : ''}`}
                  style={{ padding: '5px 10px', fontSize: '12px' }}
                  onClick={() => setTipoServicio(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {hayFiltrosActivos && (
              <button
                type="button"
                onClick={limpiarFiltros}
                className="h-9 px-3 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-bold cursor-pointer"
              >
                Limpiar
              </button>
            )}
          </div>
        </div>

        {/* Atajos rápidos de período (1 clic: 1 Sem., 2 Sem., 4 Sem., Mes Actual, Mes Anterior) */}
        {periodosRapidos.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-400 mr-1">
              Vista rápida:
            </span>
            {periodosRapidos.map((p) => {
              const pKey = [...p.ids].sort((a, b) => a - b).join(',');
              const activo = ciclosKey === pKey && p.ids.length > 0;
              return (
                <button
                  key={p.key}
                  type="button"
                  title={p.title}
                  onClick={() => handleSeleccionarSemanas(p.ids)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                    activo
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-300'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ERROR BANNER SI LA API FALLA */}
      {isError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-between gap-3">
          <span>
            <AlertTriangle className="w-4 h-4 inline mr-1.5 text-rose-600" />
            {(error as any)?.response?.data?.message || (error as any)?.message || 'No se pudo cargar la radiografía financiera.'}
          </span>
          <button
            type="button"
            onClick={() => refetch()}
            className="px-3 py-1 rounded-lg bg-rose-600 text-white border-0 text-xs font-bold cursor-pointer shrink-0"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* 3. KPIS MAESTROS: ESPERADO VS. REAL EN CAJA (5 TARJETAS COMPACTAS) */}
      {(() => {
        const facturadoUSD = Number(pl?.ingresosVentasUSD || 0);
        const cobradoUSD = Number(pl?.totalCobradoCompaniasUSD || 0);
        const pctCobrado = facturadoUSD > 0 ? Math.min(100, Math.round((cobradoUSD / facturadoUSD) * 1000) / 10) : 0;
        const costoFincasUSD = Number(pl?.costoLecheTotalUSD || 0);
        const pagadoFincasUSD = Number(pl?.totalPagadoFincasUSD || 0);
        const pctPagadoFincas = costoFincasUSD > 0 ? Math.min(100, Math.round((pagadoFincasUSD / costoFincasUSD) * 1000) / 10) : 0;
        const semanaCobradaCompleta = facturadoUSD > 0 && pctCobrado >= 99.5;
        return (
          <div className="tzl-kpi-focus grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3.5">
            {/* 1. INGRESOS (VENTA) — ESPERADO + AVANCE COBRANZA */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setTab('companias')}
              title="Ver detalle en Cobros a Compañías"
              className="bg-white p-4 rounded-xl border border-slate-200 hover:border-blue-400 shadow-xs cursor-pointer transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase text-slate-500">Ingresos (Venta)</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTabModalIngresos('despachos');
                    setModalIngresosOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-extrabold bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 cursor-pointer"
                  title="Ver detalle por compañía, tipo de leche, editar precios USD y ver abonos"
                >
                  <Eye className="w-3 h-3" /> Detalle
                </button>
              </div>
              <div className="text-xl font-black text-blue-900 font-mono mt-0.5">{fmtUSD(facturadoUSD)}</div>
              <div className="text-[10.5px] font-mono text-slate-500 space-y-0.5 mt-0.5">
                {(Number(pl?.litrosVendidosRuta || 0) > 0 || Number(pl?.litrosFleteTransporte || 0) === 0) && (
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-sky-700 font-bold">{labelServicioPropio}: {fmtUSD(pl?.ingresosVentaRutaUSD ?? facturadoUSD)}</span>
                    <span className="text-slate-500">{fmtUSD(pl?.precioPromedioVentaUSD, 4)}/L</span>
                  </div>
                )}
                {Number(pl?.litrosFleteTransporte || 0) > 0 && (
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-purple-700 font-bold">Transp. Terceros: {fmtUSD(pl?.ingresosFleteTransporteUSD)}</span>
                    <span className="text-slate-500">{fmtUSD(pl?.precioPromedioFleteUSD, 4)}/L</span>
                  </div>
                )}
              </div>
              <div className="mt-2 space-y-1">
                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div className="h-full bg-emerald-500 rounded-full transition-all" style={{ width: `${pctCobrado}%` }} />
                </div>
                <div className="flex items-center justify-between text-[10.5px] font-mono">
                  <span className="font-bold text-emerald-700">Cobrado {fmtUSD(cobradoUSD)} ({pctCobrado}%)</span>
                  {despachosSinPrecioCount > 0 && (
                    <span className="text-[9.5px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 px-1 rounded">
                      {despachosSinPrecioCount} sin $
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* 2. COSTO LECHE (FINCAS) — ESPERADO + AVANCE PAGOS */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setTab('fincas')}
              title="Ver detalle en Pagos a Fincas"
              className="bg-white p-4 rounded-xl border border-slate-200 hover:border-sky-400 shadow-xs cursor-pointer transition-colors"
            >
              <span className="text-[11px] font-bold uppercase text-slate-500">Costo Leche (Fincas)</span>
              <div className="text-xl font-black text-slate-800 font-mono mt-0.5">{fmtUSD(costoFincasUSD)}</div>
              <div className="text-[10.5px] font-mono text-slate-400">
                {fmtLts(vol?.litrosEntradosRuta)} comprados · Prom {fmtUSD(pl?.precioPromedioCompraUSD, 4)}/L
              </div>
              <div className="mt-2 space-y-1">
                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div className="h-full bg-sky-500 rounded-full transition-all" style={{ width: `${pctPagadoFincas}%` }} />
                </div>
                <div className="text-[10.5px] font-mono font-bold text-sky-700">
                  Pagado {fmtUSD(pagadoFincasUSD)} ({pctPagadoFincas}%)
                </div>
              </div>
            </div>

            {/* 3. GANANCIA ESPERADA (PROYECTADA AL 100%) */}
            <div className="bg-white p-4 rounded-xl border border-emerald-200 shadow-xs">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-bold uppercase text-emerald-700">Ganancia Esperada</span>
                <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">100%</span>
              </div>
              <div className={`text-xl font-black font-mono mt-0.5 ${(pl?.margenBrutoUSD || 0) >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                {fmtUSD(pl?.margenBrutoUSD)}
              </div>
              <div className="text-[11px] font-mono text-slate-500">{fmtBs(pl?.margenBrutoBs)}</div>
              <div className="text-[10.5px] font-bold text-slate-500 mt-1">
                {(pl?.margenBrutoPct || 0).toFixed(2)}% · {fmtUSD(pl?.margenBrutoPorLitroUSD, 4)}/L
              </div>
            </div>

            {/* 4. RENTABILIDAD NETA ESPERADA */}
            <div className="p-4 rounded-xl border border-emerald-300 shadow-xs bg-linear-to-br from-emerald-50 to-white">
              <span className="text-[11px] font-extrabold uppercase text-emerald-900">Rentabilidad Neta Esperada</span>
              <div className={`text-xl font-black font-mono mt-0.5 ${calc.margenNetoDinamicoUSD >= 0 ? 'text-emerald-800' : 'text-rose-600'}`}>
                {fmtUSD(calc.margenNetoDinamicoUSD)}
              </div>
              <div className="text-[11px] font-mono text-emerald-700">{fmtBs(calc.margenNetoDinamicoBs)}</div>
              <div className="text-[10.5px] font-bold text-emerald-800 mt-1">
                {calc.margenNetoDinamicoPct.toFixed(2)}% · {fmtUSD(calc.gananciaPorLitroDinamicaUSD, 4)}/L
              </div>
            </div>

            {/* 5. CAJA REAL HOY (COBRADO − PAGADO) */}
            <div className="bg-white p-4 rounded-xl border border-indigo-200 shadow-xs">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-bold uppercase text-indigo-700">Caja Real Hoy</span>
                <span
                  className={`text-[9.5px] font-extrabold px-1.5 py-0.5 rounded-full border ${
                    semanaCobradaCompleta
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {semanaCobradaCompleta ? 'Cobrada 100%' : `En cobranza ${pctCobrado}%`}
                </span>
              </div>
              <div className={`text-xl font-black font-mono mt-0.5 ${(pl?.flujoCajaNetoUSD || 0) >= 0 ? 'text-indigo-800' : 'text-rose-600'}`}>
                {fmtUSD(pl?.flujoCajaNetoUSD)}
              </div>
              <div className="text-[11px] font-mono text-slate-500">{fmtBs(pl?.flujoCajaNetoBs)}</div>
              <div className="text-[10.5px] text-slate-500 mt-1 font-mono">
                Cobrado {fmtUSD(cobradoUSD)} · Pagado {fmtUSD(pagadoFincasUSD + (pl?.totalPagadoPersonalUSD || 0))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 4. SWITCHES OPCIONALES DE GASTOS EN MARGEN NETO */}
      <div className="px-4 py-2.5 bg-slate-50 rounded-xl border border-slate-200 flex flex-wrap items-center gap-3 text-xs">
        <span className="font-extrabold text-slate-700 flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600" />
          Incluir en Margen Neto:
        </span>
        {[
          { label: `Nómina (${fmtUSD(pl?.gastoNominaUSD)})`, checked: incNomina, set: setIncNomina, show: true },
          { label: `Combustible (${fmtUSD(pl?.gastoCombustibleUSD)})`, checked: incCombustible, set: setIncCombustible, show: hasCombustible },
          { label: `Mantenimiento (${fmtUSD(pl?.gastoMantenimientoUSD)})`, checked: incMantenimiento, set: setIncMantenimiento, show: hasMantenimiento },
          { label: `Repuestos (${fmtUSD(pl?.gastoRepuestosUSD)})`, checked: incRepuestos, set: setIncRepuestos, show: hasRepuestos },
          { label: `Gastos WhatsApp (${fmtUSD(pl?.gastoWhatsAppUSD)})`, checked: incGastosWhatsApp, set: setIncGastosWhatsApp, show: hasGastosWhatsApp },
          { label: `Merma Valorizada (${fmtUSD(pl?.costoMermaValorizadaUSD)})`, checked: incMermaValorizada, set: setIncMermaValorizada, show: true },
        ]
          .filter((g) => g.show)
          .map((g) => (
            <label
              key={g.label}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border cursor-pointer font-bold transition-colors ${
                g.checked
                  ? 'bg-white border-indigo-300 text-indigo-900 shadow-2xs'
                  : 'bg-slate-100 border-slate-200 text-slate-400'
              }`}
            >
              <input
                type="checkbox"
                checked={g.checked}
                onChange={(e) => g.set(e.target.checked)}
                className="accent-indigo-600 cursor-pointer"
              />
              {g.label}
            </label>
          ))}
        <button
          type="button"
          onClick={() => setTab('gastos')}
          title="Ver desglose en Gastos Operativos"
          className="ml-auto font-mono font-extrabold text-rose-700 hover:underline bg-transparent border-0 cursor-pointer p-0 text-xs"
        >
          Gastos Aplicados: -{fmtUSD(calc.gastosSeleccionadosUSD)} ({fmtBs(calc.gastosSeleccionadosBs)}) ↗
        </button>
      </div>

      {/* 5. PESTAÑAS DE RADIOGRAFÍA DETALLADA */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'resumen' as TabAdmin, label: 'Resumen P&L & Silos', icon: <TrendingUp className="w-4 h-4" /> },
          { id: 'volumen' as TabAdmin, label: `Entradas, Salidas & Mermas (${rad?.mermasDetalle?.length || 0})`, icon: <Milk className="w-4 h-4" /> },
          { id: 'fincas' as TabAdmin, label: `Pagos a Fincas (${rad?.pagosFincas?.length || 0})`, icon: <Wallet className="w-4 h-4" /> },
          { id: 'companias' as TabAdmin, label: `Cobros a Compañías (${rad?.cobrosCompanias?.length || 0})`, icon: <Building className="w-4 h-4" /> },
          { id: 'gastos' as TabAdmin, label: `Gastos Operativos (${rad?.gastosOperativos?.length || 0})`, icon: <Wrench className="w-4 h-4" /> },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition-all ${
              tab === t.id
                ? 'bg-blue-700 text-white shadow-sm'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: RESUMEN P&L + BALANCE DE SILOS */}
      {tab === 'resumen' && (
        <div className="tzl-tab-crossfade grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Estado de Resultados (Comparativa Esperado vs. Real en Caja) */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-600" />
                Estado de Resultados — {rad?.codigoCiclo || 'Período'}
              </h3>
              <span className="text-[10.5px] font-bold text-slate-500">
                Esperado (100%) vs. Real en Caja
              </span>
            </div>
            {(() => {
              const cobradoUSD = Number(pl?.totalCobradoCompaniasUSD || 0);
              const pagadoFincasUSD = Number(pl?.totalPagadoFincasUSD || 0);
              const margenBrutoCajaUSD = cobradoUSD - pagadoFincasUSD;
              const gastosPagadosUSD =
                Number(pl?.totalPagadoPersonalUSD || 0) +
                (incCombustible ? Number(pl?.gastoCombustibleUSD || 0) : 0) +
                (incMantenimiento ? Number(pl?.gastoMantenimientoUSD || 0) : 0) +
                (incRepuestos ? Number(pl?.gastoRepuestosUSD || 0) : 0);
              const cajaRealNetaUSD = cobradoUSD - pagadoFincasUSD - gastosPagadosUSD;
              return (
                <div className="divide-y divide-slate-100 text-xs">
                  <div className="pb-2 grid grid-cols-12 items-center text-[10px] font-extrabold uppercase text-slate-400">
                    <span className="col-span-6">Concepto</span>
                    <span className="col-span-3 text-right">Esperado</span>
                    <span className="col-span-3 text-right text-indigo-600">Real en Caja</span>
                  </div>
                  <div className="py-2 grid grid-cols-12 items-center">
                    <span className="col-span-6 font-bold text-slate-700 flex items-center gap-1.5">
                      <ArrowUpRight className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> (+) Venta a Compañías
                    </span>
                    <span className="col-span-3 text-right font-mono font-black text-blue-900">
                      {fmtUSD(pl?.ingresosVentasUSD)}
                    </span>
                    <span className="col-span-3 text-right font-mono font-black text-emerald-700">
                      {fmtUSD(cobradoUSD)}
                    </span>
                  </div>
                  <div className="py-2 grid grid-cols-12 items-center">
                    <span className="col-span-6 text-slate-600 pl-4">(-) Leche Fincas (Ruta + Transp.)</span>
                    <span className="col-span-3 text-right font-mono font-bold text-slate-700">
                      -{fmtUSD(pl?.costoLecheTotalUSD)}
                    </span>
                    <span className="col-span-3 text-right font-mono font-bold text-slate-700">
                      -{fmtUSD(pagadoFincasUSD)}
                    </span>
                  </div>
                  <div className="py-2 grid grid-cols-12 items-center bg-emerald-50/70 px-2 rounded-lg my-1">
                    <span className="col-span-6 font-black text-emerald-900">
                      = GANANCIA LECHE ({(pl?.margenBrutoPct || 0).toFixed(1)}%)
                    </span>
                    <span className={`col-span-3 text-right font-mono font-black ${(pl?.margenBrutoUSD || 0) >= 0 ? 'text-emerald-800' : 'text-rose-600'}`}>
                      {fmtUSD(pl?.margenBrutoUSD)}
                    </span>
                    <span className={`col-span-3 text-right font-mono font-black ${margenBrutoCajaUSD >= 0 ? 'text-indigo-800' : 'text-rose-600'}`}>
                      {fmtUSD(margenBrutoCajaUSD)}
                    </span>
                  </div>
                  <div className="py-2 grid grid-cols-12 items-center">
                    <span className="col-span-6 text-slate-600 flex items-center gap-1.5">
                      <ArrowDownRight className="w-3.5 h-3.5 text-rose-500 shrink-0" /> (-) Gastos Operativos
                    </span>
                    <span className="col-span-3 text-right font-mono font-bold text-rose-600">
                      -{fmtUSD(calc.gastosSeleccionadosUSD)}
                    </span>
                    <span className="col-span-3 text-right font-mono font-bold text-rose-600">
                      -{fmtUSD(gastosPagadosUSD)}
                    </span>
                  </div>
                  <div className="py-3 grid grid-cols-12 items-center bg-slate-900 text-white px-3 rounded-xl mt-2">
                    <div className="col-span-6">
                      <div className="font-black text-xs">= RESULTADO NETO</div>
                      <div className="text-[10.5px] text-slate-300">
                        Esperado {calc.margenNetoDinamicoPct.toFixed(1)}% · {fmtUSD(calc.gananciaPorLitroDinamicaUSD, 4)}/L
                      </div>
                    </div>
                    <div className="col-span-3 text-right font-mono">
                      <div className={`text-sm font-black ${calc.margenNetoDinamicoUSD >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {fmtUSD(calc.margenNetoDinamicoUSD)}
                      </div>
                      <div className="text-[9.5px] text-slate-400">Esperado</div>
                    </div>
                    <div className="col-span-3 text-right font-mono">
                      <div className={`text-sm font-black ${cajaRealNetaUSD >= 0 ? 'text-sky-300' : 'text-rose-400'}`}>
                        {fmtUSD(cajaRealNetaUSD)}
                      </div>
                      <div className="text-[9.5px] text-slate-400">Caja Hoy</div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Radiografía de Silos y Volumen */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Milk className="w-4 h-4 text-sky-600" />
              Radiografía Volumétrica &amp; Balance de Silos
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="p-3 rounded-lg bg-sky-50 border border-sky-200">
                <span className="text-sky-700 font-bold block">{labelEntradasPropia}</span>
                <strong className="font-mono text-sm text-sky-950">{fmtLts(vol?.litrosEntradosRuta)}</strong>
              </div>
              <div className="p-3 rounded-lg bg-purple-50 border border-purple-200">
                <span className="text-purple-700 font-bold block">{labelEntradasTerceros}</span>
                <strong className="font-mono text-sm text-purple-950">{fmtLts(vol?.litrosEntradosTransporte)}</strong>
              </div>
              <div className="p-3 rounded-lg bg-slate-100 border border-slate-200">
                <span className="text-slate-600 font-bold block">Total Entradas</span>
                <strong className="font-mono text-sm text-slate-900">{fmtLts(vol?.totalLitrosEntrados)}</strong>
              </div>
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                <span className="text-emerald-700 font-bold block">Salidas Compañías</span>
                <strong className="font-mono text-sm text-emerald-950">{fmtLts(vol?.totalLitrosSalidos)}</strong>
              </div>
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200">
                <span className="text-rose-700 font-bold block">Merma Total</span>
                <strong className="font-mono text-sm text-rose-900">
                  {fmtLts(vol?.mermaTotalLitros)} ({vol?.porcentajeMermaTotal || 0}%)
                </strong>
              </div>
              <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200">
                <span className="text-indigo-700 font-bold block">Stock Final Silos</span>
                <strong className="font-mono text-sm text-indigo-950">{fmtLts(vol?.stockFinalSilos)}</strong>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
              <div className="font-extrabold text-slate-700">Desglose por Tipo de Leche y Silo:</div>
              <div className="flex flex-wrap gap-3 text-slate-600 font-mono">
                <span>Vaca: <strong>{fmtLts(vol?.litrosVaca)}</strong></span>
                {hasBufala && <span>Búfala: <strong>{fmtLts(vol?.litrosBufala)}</strong></span>}
                <span>Ácida: <strong>{fmtLts(vol?.litrosAcida)}</strong></span>
                {Number(vol?.litrosDiferidos || 0) > 0 && (
                  <span>Diferidos: <strong>{fmtLts(vol?.litrosDiferidos)}</strong></span>
                )}
              </div>
              <div className="flex flex-wrap gap-3 text-slate-600 font-mono pt-1 border-t border-slate-200">
                <span>Inicial Silo: <strong>{fmtLts(vol?.stockInicialSilos)}</strong></span>
                <span>Ajuste Silo: <strong className={Number(vol?.ajusteFinalSilo || 0) < 0 ? 'text-rose-600' : 'text-emerald-700'}>{fmtLts(vol?.ajusteFinalSilo)}</strong></span>
                <span>Merma Ruta: <strong>{fmtLts(vol?.mermaRutaLitros)}</strong></span>
                <span>Merma Compañías: <strong>{fmtLts(vol?.mermaQueseraLitros)}</strong></span>
              </div>
            </div>

            {/* Control de Confirmaciones de Entrada y Salida */}
            {rad?.confirmaciones && (
              <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                    {rad.confirmaciones.totalPendientes === 0 ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    )}
                    Confirmaciones de Entrada y Salida
                  </span>
                  {rad.confirmaciones.totalPendientes === 0 ? (
                    <span className="text-[10.5px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                      100% Confirmado
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setTab('volumen')}
                      className="text-[10.5px] font-extrabold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100 cursor-pointer"
                    >
                      {rad.confirmaciones.totalPendientes} pendiente(s) · {fmtLts(rad.confirmaciones.totalLitrosPendientes)} ↗
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                  {[
                    {
                      label: 'Finca ➔ Receptoría',
                      conf: rad.confirmaciones.fincaReceptoriaConfirmados,
                      tot: rad.confirmaciones.fincaReceptoriaTotal,
                      pend: rad.confirmaciones.fincaReceptoriaPendientes,
                      ltsPend: rad.confirmaciones.fincaReceptoriaLitrosPendientes,
                    },
                    {
                      label: 'Finca ➔ Compañía',
                      conf: rad.confirmaciones.fincaCompaniaConfirmados,
                      tot: rad.confirmaciones.fincaCompaniaTotal,
                      pend: rad.confirmaciones.fincaCompaniaPendientes,
                      ltsPend: rad.confirmaciones.fincaCompaniaLitrosPendientes,
                    },
                    {
                      label: 'Receptoría ➔ Compañía',
                      conf: rad.confirmaciones.receptoriaCompaniaConfirmados,
                      tot: rad.confirmaciones.receptoriaCompaniaTotal,
                      pend: rad.confirmaciones.receptoriaCompaniaPendientes,
                      ltsPend: rad.confirmaciones.receptoriaCompaniaLitrosPendientes,
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      onClick={() => item.pend > 0 && setTab('volumen')}
                      className={`px-2.5 py-2 rounded-lg border flex flex-col gap-0.5 ${
                        item.pend > 0
                          ? 'bg-amber-50/70 border-amber-200 cursor-pointer hover:bg-amber-50'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <span className="font-bold text-slate-600">{item.label}</span>
                      <div className="flex items-center justify-between gap-1 font-mono">
                        <span className={`font-black ${item.pend > 0 ? 'text-amber-800' : 'text-emerald-700'}`}>
                          {item.conf}/{item.tot}
                        </span>
                        <span className={`text-[10px] font-bold ${item.pend > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                          {item.pend > 0 ? `${item.pend} sin conf.` : 'OK'}
                        </span>
                      </div>
                      {item.pend > 0 && (
                        <span className="text-[10px] font-mono text-amber-800">{fmtLts(item.ltsPend)} pend.</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: ENTRADAS, SALIDAS Y MERMAS */}
      {tab === 'volumen' && (
        <div className="space-y-4">
          {rad?.confirmaciones && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
              <div className="p-4 border-b border-slate-100 flex flex-wrap justify-between items-center gap-2">
                <h3 className="text-sm font-black text-slate-800 flex items-center gap-2">
                  {rad.confirmaciones.totalPendientes === 0 ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                  )}
                  Control de Confirmaciones (Finca ➔ Receptoría / Compañías)
                </h3>
                <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                    Finca➔Recep: {rad.confirmaciones.fincaReceptoriaConfirmados}/{rad.confirmaciones.fincaReceptoriaTotal}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                    Finca➔Comp: {rad.confirmaciones.fincaCompaniaConfirmados}/{rad.confirmaciones.fincaCompaniaTotal}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                    Recep➔Comp: {rad.confirmaciones.receptoriaCompaniaConfirmados}/{rad.confirmaciones.receptoriaCompaniaTotal}
                  </span>
                </div>
              </div>
              {rad.confirmaciones.totalPendientes === 0 ? (
                <div className="px-4 py-3 text-xs font-bold text-emerald-700 bg-emerald-50/60 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Todas las entradas en Receptoría y salidas a Compañías de este período están confirmadas.
                </div>
              ) : (
                <DataTable
                  columns={colSinConfirmar}
                  data={rad.movimientosSinConfirmar || []}
                  isLoading={isLoading}
                  emptyMessage="Sin movimientos pendientes de confirmación."
                />
              )}
            </div>
          )}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="p-4 border-b border-slate-100 flex justify-between items-center">
              <h3 className="text-sm font-black text-slate-800">Detalle Diario — Entradas por Servicio vs. Salidas a Compañías</h3>
            </div>
            <DataTable columns={colDiario} data={rad?.diario || []} isLoading={isLoading} emptyMessage="Sin movimientos diarios en este período." />
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="p-4 border-b border-slate-100 flex justify-between items-center">
              <h3 className="text-sm font-black text-slate-800 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                Radiografía Detallada de Mermas (Ruta, Compañías y Ajuste de Silo)
              </h3>
              <span className="text-xs font-mono font-extrabold text-rose-700">
                Total Merma: {fmtLts(vol?.mermaTotalLitros)} · Valor: {fmtUSD(pl?.costoMermaValorizadaUSD)}
              </span>
            </div>
            <DataTable columns={colMermas} data={rad?.mermasDetalle || []} isLoading={isLoading} emptyMessage="No se registraron mermas ni variaciones en este período." />
          </div>
        </div>
      )}

      {/* TAB 3: PAGOS A FINCAS */}
      {tab === 'fincas' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div
              role="button"
              tabIndex={0}
              onClick={() => setFiltroEstadoFinca('TODOS')}
              className={`bg-white p-3.5 rounded-xl border cursor-pointer transition-all ${
                filtroEstadoFinca === 'TODOS' ? 'border-slate-900 ring-2 ring-slate-900/10' : 'border-slate-200'
              }`}
            >
              <span className="text-[11px] font-bold text-slate-500">Total Bruto Fincas</span>
              <div className="text-lg font-black font-mono text-slate-900">{fmtUSD(rad?.pagosFincasResumen?.totalBrutoUSD)}</div>
              <div className="text-[11px] font-mono text-slate-400">{fmtBs(rad?.pagosFincasResumen?.totalBrutoBs)}</div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-amber-200">
              <span className="text-[11px] font-bold text-amber-700">Adelantos Descontados</span>
              <div className="text-lg font-black font-mono text-amber-800">-{fmtUSD(rad?.pagosFincasResumen?.totalAdelantosUSD)}</div>
              <div className="text-[11px] text-slate-400">{rad?.pagosFincasResumen?.cantidadFincas || 0} fincas en período</div>
            </div>
            <div
              role="button"
              tabIndex={0}
              onClick={() => setFiltroEstadoFinca((p) => (p === 'PAGADO' ? 'TODOS' : 'PAGADO'))}
              className={`bg-white p-3.5 rounded-xl border cursor-pointer transition-all ${
                filtroEstadoFinca === 'PAGADO' ? 'border-emerald-600 ring-2 ring-emerald-500/20' : 'border-emerald-200'
              }`}
            >
              <span className="text-[11px] font-bold text-emerald-700">Ya Pagado ({rad?.pagosFincasResumen?.fincasPagadas || 0})</span>
              <div className="text-lg font-black font-mono text-emerald-700">{fmtUSD(rad?.pagosFincasResumen?.totalPagadoUSD)}</div>
              <div className="text-[11px] font-mono text-slate-400">{fmtBs(rad?.pagosFincasResumen?.totalPagadoBs)}</div>
            </div>
            <div
              role="button"
              tabIndex={0}
              onClick={() => setFiltroEstadoFinca((p) => (p === 'PENDIENTE' ? 'TODOS' : 'PENDIENTE'))}
              className={`bg-white p-3.5 rounded-xl border cursor-pointer transition-all ${
                filtroEstadoFinca === 'PENDIENTE' ? 'border-rose-600 ring-2 ring-rose-500/20' : 'border-rose-200'
              }`}
            >
              <span className="text-[11px] font-bold text-rose-700">Pendiente por Pagar ({rad?.pagosFincasResumen?.fincasPendientes || 0})</span>
              <div className="text-lg font-black font-mono text-rose-600">{fmtUSD(rad?.pagosFincasResumen?.totalPendienteUSD)}</div>
              <div className="text-[11px] font-mono text-slate-400">{fmtBs(rad?.pagosFincasResumen?.totalPendienteBs)}</div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <DataTable columns={colFincas} data={pagosFincasFiltrados} isLoading={isLoading} emptyMessage="No hay compras a fincas en este período." />
          </div>
        </div>
      )}

      {/* TAB 4: COBROS A COMPAÑÍAS */}
      {tab === 'companias' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div
              role="button"
              tabIndex={0}
              onClick={() => setSoloCompaniasConSaldo(false)}
              className={`bg-white p-3.5 rounded-xl border cursor-pointer transition-all ${
                !soloCompaniasConSaldo ? 'border-blue-600 ring-2 ring-blue-500/15' : 'border-slate-200'
              }`}
            >
              <span className="text-[11px] font-bold text-slate-500">Total Facturado</span>
              <div className="text-lg font-black font-mono text-blue-900">{fmtUSD(rad?.cobrosCompaniasResumen?.totalFacturadoUSD)}</div>
              <div className="text-[11px] font-mono text-slate-400">{fmtBs(rad?.cobrosCompaniasResumen?.totalFacturadoBs)}</div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-emerald-200">
              <span className="text-[11px] font-bold text-emerald-700">Total Cobrado / Abonado</span>
              <div className="text-lg font-black font-mono text-emerald-700">{fmtUSD(rad?.cobrosCompaniasResumen?.totalCobradoUSD)}</div>
              <div className="text-[11px] font-mono text-slate-400">{fmtBs(rad?.cobrosCompaniasResumen?.totalCobradoBs)}</div>
            </div>
            <div
              role="button"
              tabIndex={0}
              onClick={() => setSoloCompaniasConSaldo((p) => !p)}
              className={`bg-white p-3.5 rounded-xl border cursor-pointer transition-all ${
                soloCompaniasConSaldo ? 'border-rose-600 ring-2 ring-rose-500/20' : 'border-rose-200'
              }`}
            >
              <span className="text-[11px] font-bold text-rose-700">Saldo Por Cobrar</span>
              <div className="text-lg font-black font-mono text-rose-600">{fmtUSD(rad?.cobrosCompaniasResumen?.totalPendienteUSD)}</div>
              <div className="text-[11px] font-mono text-slate-400">{fmtBs(rad?.cobrosCompaniasResumen?.totalPendienteBs)}</div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-indigo-200">
              <span className="text-[11px] font-bold text-indigo-700">% Cobranza</span>
              <div className="text-lg font-black font-mono text-indigo-800">{rad?.cobrosCompaniasResumen?.porcentajeCobranza || 0}%</div>
              <div className="text-[11px] text-slate-400">{rad?.cobrosCompaniasResumen?.cantidadAbonos || 0} abonos registrados</div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-800 m-0">
                Resumen por Compañía {soloCompaniasConSaldo ? '(Solo con saldo pendiente)' : ''}
              </h3>
              {soloCompaniasConSaldo && (
                <button
                  type="button"
                  onClick={() => setSoloCompaniasConSaldo(false)}
                  className="text-xs font-bold text-slate-600 hover:text-slate-900 bg-slate-100 px-2.5 py-1 rounded-lg border-0 cursor-pointer"
                >
                  Ver todas
                </button>
              )}
            </div>
            <DataTable columns={colCompanias} data={cobrosCompaniasFiltrados} isLoading={isLoading} emptyMessage="No hay facturación a compañías en este período." />
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="p-4 border-b border-slate-100">
              <h3 className="text-sm font-black text-slate-800 m-0">Detalle de Abonos Recibidos</h3>
            </div>
            <DataTable columns={colAbonos} data={rad?.abonosCompaniasDetalle || []} isLoading={isLoading} emptyMessage="No se registraron abonos de compañías en este período." />
          </div>
        </div>
      )}

      {/* TAB 5: GASTOS OPERATIVOS & FLOTA */}
      {tab === 'gastos' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div
              role="button"
              tabIndex={0}
              onClick={() => setFiltroCatGasto((p) => (p === 'NOMINA' ? 'TODOS' : 'NOMINA'))}
              className={`bg-white p-3.5 rounded-xl border cursor-pointer transition-all ${
                filtroCatGasto === 'NOMINA' ? 'border-blue-600 ring-2 ring-blue-500/20' : 'border-blue-200'
              }`}
            >
              <span className="text-[11px] font-bold text-blue-700">Nómina / Personal</span>
              <div className="text-lg font-black font-mono text-blue-900">{fmtUSD(pl?.gastoNominaUSD)}</div>
              <div className="text-[11px] font-mono text-slate-400">{fmtBs((pl?.gastoNominaUSD || 0) * tasaBcv)}</div>
            </div>
            {hasCombustible && (
              <div
                role="button"
                tabIndex={0}
                onClick={() => setFiltroCatGasto((p) => (p === 'COMBUSTIBLE' ? 'TODOS' : 'COMBUSTIBLE'))}
                className={`bg-white p-3.5 rounded-xl border cursor-pointer transition-all ${
                  filtroCatGasto === 'COMBUSTIBLE' ? 'border-amber-600 ring-2 ring-amber-500/20' : 'border-amber-200'
                }`}
              >
                <span className="text-[11px] font-bold text-amber-700">Combustible</span>
                <div className="text-lg font-black font-mono text-amber-800">{fmtUSD(pl?.gastoCombustibleUSD)}</div>
                <div className="text-[11px] font-mono text-slate-400">{fmtBs((pl?.gastoCombustibleUSD || 0) * tasaBcv)}</div>
              </div>
            )}
            {hasMantenimiento && (
              <div
                role="button"
                tabIndex={0}
                onClick={() => setFiltroCatGasto((p) => (p === 'MANTENIMIENTO' ? 'TODOS' : 'MANTENIMIENTO'))}
                className={`bg-white p-3.5 rounded-xl border cursor-pointer transition-all ${
                  filtroCatGasto === 'MANTENIMIENTO' ? 'border-rose-600 ring-2 ring-rose-500/20' : 'border-rose-200'
                }`}
              >
                <span className="text-[11px] font-bold text-rose-700">Mantenimiento</span>
                <div className="text-lg font-black font-mono text-rose-700">{fmtUSD(pl?.gastoMantenimientoUSD)}</div>
                <div className="text-[11px] font-mono text-slate-400">{fmtBs((pl?.gastoMantenimientoUSD || 0) * tasaBcv)}</div>
              </div>
            )}
            {hasRepuestos && (
              <div
                role="button"
                tabIndex={0}
                onClick={() => setFiltroCatGasto((p) => (p === 'REPUESTOS' ? 'TODOS' : 'REPUESTOS'))}
                className={`bg-white p-3.5 rounded-xl border cursor-pointer transition-all ${
                  filtroCatGasto === 'REPUESTOS' ? 'border-purple-600 ring-2 ring-purple-500/20' : 'border-purple-200'
                }`}
              >
                <span className="text-[11px] font-bold text-purple-700">Repuestos</span>
                <div className="text-lg font-black font-mono text-purple-800">{fmtUSD(pl?.gastoRepuestosUSD)}</div>
                <div className="text-[11px] font-mono text-slate-400">{fmtBs((pl?.gastoRepuestosUSD || 0) * tasaBcv)}</div>
              </div>
            )}
            {hasGastosWhatsApp && (
              <div
                role="button"
                tabIndex={0}
                onClick={() => setFiltroCatGasto((p) => (p === 'WHATSAPP' ? 'TODOS' : 'WHATSAPP'))}
                className={`bg-white p-3.5 rounded-xl border cursor-pointer transition-all ${
                  filtroCatGasto === 'WHATSAPP' ? 'border-emerald-600 ring-2 ring-emerald-500/20' : 'border-emerald-200'
                }`}
              >
                <span className="text-[11px] font-bold text-emerald-700">Gastos WhatsApp (P&amp;L)</span>
                <div className="text-lg font-black font-mono text-emerald-800">{fmtUSD(pl?.gastoWhatsAppUSD)}</div>
                <div className="text-[11px] font-mono text-slate-400">{fmtBs((pl?.gastoWhatsAppUSD || 0) * tasaBcv)}</div>
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <DataTable columns={colGastos} data={gastosFiltrados} isLoading={isLoading} emptyMessage="No se registraron gastos operativos en este período." />
          </div>
        </div>
      )}

      {/* MODAL DETALLE DE INGRESOS FACTURADOS (DESPACHOS, PRECIOS USD EDITABLES Y ABONOS) */}
      {modalIngresosOpen &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              backgroundColor: 'rgba(15, 23, 42, 0.65)',
              backdropFilter: 'blur(2px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
            onClick={() => setModalIngresosOpen(false)}
          >
            <div
              style={{
                width: '96vw',
                maxWidth: '980px',
                maxHeight: '88vh',
              }}
              className="bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
            {/* Cabecera oscura de alto contraste */}
            <div className="bg-slate-900 text-white px-5 py-3.5 rounded-t-2xl flex items-center justify-between gap-3 shrink-0">
              <div>
                <h2 className="text-[15px] font-black tracking-tight flex items-center gap-2 text-white">
                  <Building className="w-4 h-4 text-sky-400 shrink-0" />
                  Detalle de Ingresos Facturados — {rad?.codigoCiclo || 'Período'}
                </h2>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Edita el precio USD/L y presiona Enter o Guardar para recalcular al instante.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalIngresosOpen(false)}
                className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center border-0 cursor-pointer shrink-0"
                aria-label="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Cuerpo scrolleable */}
            <div className="p-4 overflow-y-auto space-y-3.5 flex-1">
              {/* Resumen compacto superior */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="px-3 py-2.5 rounded-xl bg-blue-50/80 border border-blue-200">
                  <span className="text-[10px] font-bold uppercase text-blue-700 block">Facturado Total</span>
                  <strong className="font-mono text-base font-black text-blue-950">{fmtUSD(pl?.ingresosVentasUSD)}</strong>
                  <span className="block text-[10.5px] font-mono text-blue-700">
                    {fmtLts(vol?.totalLitrosRecibidosQueseras)} · {fmtUSD(pl?.precioPromedioVentaUSD, 4)}/L
                  </span>
                </div>
                <div className="px-3 py-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200">
                  <span className="text-[10px] font-bold uppercase text-emerald-700 block">Abonos / Cobrado</span>
                  <strong className="font-mono text-base font-black text-emerald-800">
                    {fmtUSD(rad?.cobrosCompaniasResumen?.totalCobradoUSD)}
                  </strong>
                  <span className="block text-[10.5px] font-mono text-emerald-700">
                    {rad?.cobrosCompaniasResumen?.cantidadAbonos || 0} abono(s) · {rad?.cobrosCompaniasResumen?.porcentajeCobranza || 0}%
                  </span>
                </div>
                <div className="px-3 py-2.5 rounded-xl bg-rose-50/80 border border-rose-200">
                  <span className="text-[10px] font-bold uppercase text-rose-700 block">Por Cobrar</span>
                  <strong className="font-mono text-base font-black text-rose-700">
                    {fmtUSD(rad?.cobrosCompaniasResumen?.totalPendienteUSD)}
                  </strong>
                  <span className="block text-[10.5px] font-mono text-rose-600">
                    {fmtBs(rad?.cobrosCompaniasResumen?.totalPendienteBs)}
                  </span>
                </div>
                <div
                  className={`px-3 py-2.5 rounded-xl border ${
                    despachosSinPrecioCount > 0 ? 'bg-amber-50 border-amber-300' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase text-slate-600 block">Sin Precio ($0)</span>
                  <strong className={`font-mono text-base font-black ${despachosSinPrecioCount > 0 ? 'text-amber-800' : 'text-emerald-700'}`}>
                    {despachosSinPrecioCount}
                  </strong>
                  <span className="block text-[10.5px] text-slate-500">
                    {despachosSinPrecioCount > 0 ? 'Resaltados en amarillo' : 'Todos valorizados'}
                  </span>
                </div>
              </div>

              {/* Barra única: Pestañas + Switch Agrupado / Detallado */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTabModalIngresos('despachos')}
                    style={{ borderRadius: '8px' }}
                    className={`px-3 py-1.5 text-xs font-extrabold cursor-pointer border transition-colors ${
                      tabModalIngresos === 'despachos'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Precios por Compañía ({ingresosAgrupados.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTabModalIngresos('abonos')}
                    style={{ borderRadius: '8px' }}
                    className={`px-3 py-1.5 text-xs font-extrabold cursor-pointer border transition-colors ${
                      tabModalIngresos === 'abonos'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Abonos / Pagos ({rad?.abonosCompaniasDetalle?.length || 0})
                  </button>
                </div>

                {tabModalIngresos === 'despachos' && (
                  <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setVistaAgrupadaIngresos(true)}
                      className={`px-2.5 py-1 rounded-md border-0 cursor-pointer transition-colors ${
                        vistaAgrupadaIngresos ? 'bg-white text-slate-900 shadow-xs' : 'bg-transparent text-slate-500'
                      }`}
                    >
                      Agrupado ({ingresosAgrupados.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setVistaAgrupadaIngresos(false)}
                      className={`px-2.5 py-1 rounded-md border-0 cursor-pointer transition-colors ${
                        !vistaAgrupadaIngresos ? 'bg-white text-slate-900 shadow-xs' : 'bg-transparent text-slate-500'
                      }`}
                    >
                      Por viaje ({rad?.despachosIngresosDetalle?.length || 0})
                    </button>
                  </div>
                )}
              </div>

              {tabModalIngresos === 'despachos' ? (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <DataTable
                    columns={vistaAgrupadaIngresos ? colIngresosAgrupados : colDespachosIngresos}
                    data={vistaAgrupadaIngresos ? ingresosAgrupados : rad?.despachosIngresosDetalle || []}
                    isLoading={isLoading}
                    emptyMessage="No hay despachos facturados en este período."
                  />
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs font-extrabold text-slate-700">
                      Resumen por Compañía (Facturado vs. Cobrado)
                    </div>
                    <DataTable
                      columns={colCompanias}
                      data={rad?.cobrosCompanias || []}
                      isLoading={isLoading}
                      emptyMessage="Sin compañías en este período."
                    />
                  </div>
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs font-extrabold text-slate-700">
                      Abonos / Pagos Registrados ({rad?.abonosCompaniasDetalle?.length || 0})
                    </div>
                    <DataTable
                      columns={colAbonos}
                      data={rad?.abonosCompaniasDetalle || []}
                      isLoading={isLoading}
                      emptyMessage="No hay abonos registrados en este período."
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Footer separado */}
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 rounded-b-2xl flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] text-slate-500">
                {vistaAgrupadaIngresos
                  ? 'En vista agrupada, editar un precio actualiza todos los viajes de esa compañía y tipo de leche en la semana.'
                  : 'En vista por viaje, editar un precio aplica solo a ese despacho puntual.'}
              </span>
              <button
                type="button"
                onClick={() => setModalIngresosOpen(false)}
                style={{ borderRadius: '8px' }}
                className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold border-0 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>,
          document.body
        )}
    </div>
  );
};

export default AdministracionGeneralPage;
