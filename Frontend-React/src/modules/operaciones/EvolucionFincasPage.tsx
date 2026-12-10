import { getHoyLocalYMD, formatFechaLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import {
  TrendingUp,
  TrendingDown,
  Calendar,
  Truck,
  AlertTriangle,
  CheckCircle2,
  Layers,
  Sparkles,
  Wrench,
  Landmark,
  FileSpreadsheet,
  FlaskConical,
  BarChart3,
} from 'lucide-react';
import { catalogosApi } from '@/api/catalogos.api';
import { operacionesApi } from '@/api/operaciones.api';
import { finanzasApi } from '@/api/finanzas.api';
import { mantenimientoApi } from '@/api/mantenimiento.api';
import { examenesLecheApi, type ExamenLecheDto } from '@/api/examenesLeche.api';
import { useAuth } from '@/hooks/useAuth';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import {
  TendenciaFincaModal,
  type FincaCalidadResumen,
  type DiaRecoleccionItem,
} from './TendenciaFincaModal';
import type { FincaDto, CamionDto, RutaLogisticaDto, MantenimientoCamionDto, CicloSemanalDto } from '@/types';

type ModoEvaluacion = 'SEMANA_OPERATIVA' | 'MES_QUINCENAS' | 'PERSONALIZADO_15';

interface FincaEvolucionRow {
  fincaId: number;
  fincaNombre: string;
  propietario: string;
  rutaNombre: string;
  rutaId?: number;
  promedioQ1: number; // Promedio 1ra Quincena (Lts/día)
  promedioQ2: number; // Promedio 2da Quincena (Lts/día)
  totalLitrosQ1: number;
  totalLitrosQ2: number;
  variacionLitros: number;
  variacionPorcentaje: number;
  tendencia: 'SUBE' | 'BAJA' | 'ESTABLE';
  diagnostico: string;
  alertas: string[];
  calidad?: FincaCalidadResumen;
}

export const EvolucionFincasPage: React.FC = () => {
  const { hasTenantModule } = useAuth();
  const hasCalidad = hasTenantModule('MOD_CALIDAD_LECHE');

  // Modo de evaluación de 15 días: Desde Semana Operativa Activa (hacia atrás), Mes en Quincenas o Rango Personalizado
  const [modo, setModo] = useState<ModoEvaluacion>('SEMANA_OPERATIVA');
  const [semanaSeleccionadaId, setSemanaSeleccionadaId] = useState<string>('');
  const [fincaDetalleModal, setFincaDetalleModal] = useState<FincaEvolucionRow | null>(null);
  
  // Semanas Operativas
  const { data: semanas = [] } = useQuery<CicloSemanalDto[]>({
    queryKey: ['ciclos-semanas'],
    queryFn: () => finanzasApi.getCiclos(),
  });

  // Query Ciclo Activo oficial
  const { data: cicloActivo } = useQuery<CicloSemanalDto>({
    queryKey: ['ciclo-activo'],
    queryFn: () => finanzasApi.getCicloActivo(),
    staleTime: 1000 * 60 * 30,
  });

  // Mes seleccionado en formato YYYY-MM
  const hoyStr = getHoyLocalYMD();
  const [mesSeleccionado, setMesSeleccionado] = useState<string>(() => hoyStr.substring(0, 7));

  // Fechas para rango personalizado de 15 días
  const [fechaFinCustom, setFechaFinCustom] = useState<string>(hoyStr);
  const [diasPersonalizado, setDiasPersonalizado] = useState<number>(15);

  const [rutaFiltroId, setRutaFiltroId] = useState<string>('');
  const [filtroTendencia, setFiltroTendencia] = useState<'TODOS' | 'BAJA' | 'SUBE' | 'ALERTA_CALIDAD'>('TODOS');

  // Cálculo de los dos rangos de 15 días para la comparativa
  const rangosEvaluacion = useMemo(() => {
    if (modo === 'SEMANA_OPERATIVA') {
      const semanaTarget = semanas.find((s) => String(s.id || (s as any).Id) === semanaSeleccionadaId) || cicloActivo;
      let refDate = new Date();
      if (semanaTarget?.fechaFin) {
        refDate = new Date(semanaTarget.fechaFin.split('T')[0] + 'T23:59:59');
      }

      // 2da Quincena (Semana Operativa Activa 44 hacia atrás: 14 días)
      const p2FinDate = new Date(refDate);
      const p2IniDate = new Date(refDate);
      p2IniDate.setDate(p2FinDate.getDate() - 13);

      // 1ra Quincena (14 días inmediatamente anteriores)
      const p1FinDate = new Date(p2IniDate);
      p1FinDate.setDate(p2IniDate.getDate() - 1);
      const p1IniDate = new Date(p1FinDate);
      p1IniDate.setDate(p1FinDate.getDate() - 13);

      const p2Fin = formatFechaLocalYMD(p2FinDate);
      const p2Inicio = formatFechaLocalYMD(p2IniDate);
      const p1Fin = formatFechaLocalYMD(p1FinDate);
      const p1Inicio = formatFechaLocalYMD(p1IniDate);

      const fmtD = (s: string) => {
        const parts = s.split('-');
        return `${parts[2]}/${parts[1]}`;
      };

      return {
        etiquetaP1: `1RA QUINCENA (${fmtD(p1Inicio)} al ${fmtD(p1Fin)})`,
        etiquetaP2: `2DA QUINCENA (${fmtD(p2Inicio)} al ${fmtD(p2Fin)})`,
        p1Inicio,
        p1Fin,
        p2Inicio,
        p2Fin,
        diasP1: 14,
        diasP2: 14,
      };
    } else if (modo === 'MES_QUINCENAS') {
      const [yearStr, monthStr] = mesSeleccionado.split('-');
      const now = new Date();
      const year = parseInt(yearStr, 10) || now.getFullYear();
      const month = parseInt(monthStr, 10) || (now.getMonth() + 1);
      
      const ultimoDiaMes = new Date(year, month, 0).getDate();

      const q1Inicio = `${mesSeleccionado}-01`;
      const q1Fin = `${mesSeleccionado}-15`;
      const q2Inicio = `${mesSeleccionado}-16`;
      const q2Fin = `${mesSeleccionado}-${String(ultimoDiaMes).padStart(2, '0')}`;

      return {
        etiquetaP1: `1ra Quincena (1 - 15 ${mesSeleccionado})`,
        etiquetaP2: `2da Quincena (16 - ${ultimoDiaMes} ${mesSeleccionado})`,
        p1Inicio: q1Inicio,
        p1Fin: q1Fin,
        p2Inicio: q2Inicio,
        p2Fin: q2Fin,
        diasP1: 15,
        diasP2: ultimoDiaMes - 15,
      };
    } else {
      // Rango personalizado de N días (ej. 15 días)
      const finDate = new Date(fechaFinCustom);
      const iniDate = new Date(finDate);
      iniDate.setDate(finDate.getDate() - (diasPersonalizado - 1));

      const prevFinDate = new Date(iniDate);
      prevFinDate.setDate(iniDate.getDate() - 1);
      const prevIniDate = new Date(prevFinDate);
      prevIniDate.setDate(prevFinDate.getDate() - (diasPersonalizado - 1));

      const p2Fin = formatFechaLocalYMD(finDate);
      const p2Inicio = formatFechaLocalYMD(iniDate);
      const p1Fin = formatFechaLocalYMD(prevFinDate);
      const p1Inicio = formatFechaLocalYMD(prevIniDate);

      return {
        etiquetaP1: `15 Días Previos (${p1Inicio} al ${p1Fin})`,
        etiquetaP2: `Últimos 15 Días (${p2Inicio} al ${p2Fin})`,
        p1Inicio,
        p1Fin,
        p2Inicio,
        p2Fin,
        diasP1: diasPersonalizado,
        diasP2: diasPersonalizado,
      };
    }
  }, [modo, semanas, semanaSeleccionadaId, cicloActivo, mesSeleccionado, fechaFinCustom, diasPersonalizado]);

  // Queries de datos
  const { data: fincas = [], isLoading: loadingFincas } = useQuery<FincaDto[]>({
    queryKey: ['fincas-evolucion'],
    queryFn: () => catalogosApi.getFincas(true),
  });

  const { data: camiones = [] } = useQuery<CamionDto[]>({
    queryKey: ['camiones-evolucion'],
    queryFn: () => catalogosApi.getCamiones(false),
    enabled: Boolean(rutaFiltroId),
  });

  const { data: rutas = [] } = useQuery<RutaLogisticaDto[]>({
    queryKey: ['rutas-logistica-evolucion'],
    queryFn: () => operacionesApi.getRutasLogistica(),
  });

  const { data: mantenimientos = [] } = useQuery<MantenimientoCamionDto[]>({
    queryKey: ['mantenimientos-flota'],
    queryFn: () => mantenimientoApi.getMantenimientos(),
    enabled: Boolean(rutaFiltroId),
  });

  // Query recolecciones reales de fincas en el rango evaluado (TB_RUTAS_RECOLECCION)
  const { data: recolecciones = [], isLoading: loadingRecolecciones } = useQuery<any[]>({
    queryKey: ['recolecciones-evolucion', rangosEvaluacion.p1Inicio, rangosEvaluacion.p2Fin],
    queryFn: () => operacionesApi.getRutasHoy(undefined, rangosEvaluacion.p1Inicio, rangosEvaluacion.p2Fin),
  });

  // Query exámenes Lactoscan reales en el rango evaluado (solo si MOD_CALIDAD_LECHE está activo)
  const { data: examenesCalidad = [], isLoading: loadingExamenes } = useQuery<ExamenLecheDto[]>({
    queryKey: ['examenes-calidad-evolucion', rangosEvaluacion.p1Inicio, rangosEvaluacion.p2Fin],
    queryFn: () =>
      examenesLecheApi.getExamenes({
        fechaInicio: rangosEvaluacion.p1Inicio,
        fechaFin: rangosEvaluacion.p2Fin,
      }),
    enabled: hasCalidad,
  });

  // Índice de recolecciones diarias por finca (para el modal de tendencia)
  const recoleccionesPorFincaMap = useMemo(() => {
    const map = new Map<number, Map<string, number>>();
    recolecciones.forEach((r) => {
      const rawDate = r.fecha || r.Fecha;
      const fecha = rawDate ? String(rawDate).split('T')[0] : '';
      const fId = Number(r.fincaId || r.FincaId || (r as any).finca_id);
      const litros = Number(r.litros || r.Litros || 0);
      if (!fecha || !fId || litros <= 0) return;
      if (fecha < rangosEvaluacion.p1Inicio || fecha > rangosEvaluacion.p2Fin) return;
      const byDay = map.get(fId) || new Map<string, number>();
      byDay.set(fecha, (byDay.get(fecha) || 0) + litros);
      map.set(fId, byDay);
    });
    return map;
  }, [recolecciones, rangosEvaluacion.p1Inicio, rangosEvaluacion.p2Fin]);

  // Índice de exámenes Lactoscan por finca
  const examenesPorFincaMap = useMemo(() => {
    const map = new Map<number, ExamenLecheDto[]>();
    if (!hasCalidad) return map;
    examenesCalidad.forEach((ex) => {
      const fId = Number(ex.fincaId || 0);
      if (!fId) return;
      const list = map.get(fId) || [];
      list.push(ex);
      map.set(fId, list);
    });
    return map;
  }, [examenesCalidad, hasCalidad]);

  // Mapeo de opciones para SearchableSelect de Rutas
  const rutasOptions = useMemo(() => {
    return [
      { value: '', label: 'Todas las rutas de recolección' },
      ...rutas.map((r) => ({
        value: String(r.id),
        label: `${r.nombre} (${r.camionPlaca || 'Sin camión'} - ${r.choferNombre || 'Sin chofer'})`,
      })),
    ];
  }, [rutas]);

  // Fincas estrictamente activas
  const fincasActivas = useMemo(() => {
    return fincas.filter((f) => {
      const act = f.activo;
      const actObj = (f as any).Activo;
      return act === true || actObj === true || (act !== false && actObj !== false && act !== 0 && actObj !== 0);
    });
  }, [fincas]);

  // Fincas activas filtradas por ruta
  const fincasFiltradasPorRuta = useMemo(() => {
    if (!rutaFiltroId) return fincasActivas;
    return fincasActivas.filter((f) => f.rutaId === Number(rutaFiltroId));
  }, [fincasActivas, rutaFiltroId]);

  // Construcción de la tabla de evolución calculando promedios reales de 15 días
  const tablaEvolucion = useMemo<FincaEvolucionRow[]>(() => {
    // Indexar recolecciones reales por finca y período
    const recolectadoQ1PorFinca = new Map<number, { total: number; dias: Set<string> }>();
    const recolectadoQ2PorFinca = new Map<number, { total: number; dias: Set<string> }>();

    recolecciones.forEach((r) => {
      const rawDate = r.fecha || r.Fecha;
      const fechaRecoleccion = rawDate ? String(rawDate).split('T')[0] : '';
      if (!fechaRecoleccion) return;

      const fId = Number(r.fincaId || r.FincaId || (r as any).finca_id);
      const litros = Number(r.litros || r.Litros || 0);
      if (litros <= 0 || !fId) return;

      const esQ1 = fechaRecoleccion >= rangosEvaluacion.p1Inicio && fechaRecoleccion <= rangosEvaluacion.p1Fin;
      const esQ2 = fechaRecoleccion >= rangosEvaluacion.p2Inicio && fechaRecoleccion <= rangosEvaluacion.p2Fin;

      if (esQ1) {
        const entry = recolectadoQ1PorFinca.get(fId) || { total: 0, dias: new Set<string>() };
        entry.total += litros;
        entry.dias.add(fechaRecoleccion);
        recolectadoQ1PorFinca.set(fId, entry);
      } else if (esQ2) {
        const entry = recolectadoQ2PorFinca.get(fId) || { total: 0, dias: new Set<string>() };
        entry.total += litros;
        entry.dias.add(fechaRecoleccion);
        recolectadoQ2PorFinca.set(fId, entry);
      }
    });

    return fincasFiltradasPorRuta.map((f) => {
      const dataQ1 = recolectadoQ1PorFinca.get(f.id);
      const dataQ2 = recolectadoQ2PorFinca.get(f.id);

      const totalLitrosQ1 = dataQ1 ? dataQ1.total : 0;
      const totalLitrosQ2 = dataQ2 ? dataQ2.total : 0;

      // Promedio diario = total litros / días con entregas registradas en esa quincena
      let promedioQ1 = 0;
      let promedioQ2 = 0;

      if (dataQ1 && dataQ1.dias.size > 0) {
        promedioQ1 = Math.round(dataQ1.total / dataQ1.dias.size);
      } else if (totalLitrosQ1 > 0) {
        promedioQ1 = Math.round(totalLitrosQ1 / rangosEvaluacion.diasP1);
      } else {
        promedioQ1 = f.promedioLitrosDiarios || f.ultimoLitros || 0;
      }

      if (dataQ2 && dataQ2.dias.size > 0) {
        promedioQ2 = Math.round(dataQ2.total / dataQ2.dias.size);
      } else if (totalLitrosQ2 > 0) {
        promedioQ2 = Math.round(totalLitrosQ2 / rangosEvaluacion.diasP2);
      } else {
        promedioQ2 = 0;
      }

      const variacionLitros = promedioQ2 - promedioQ1;
      const variacionPorcentaje = promedioQ1 > 0 ? Number(((variacionLitros / promedioQ1) * 100).toFixed(1)) : 0;

      let tendencia: 'SUBE' | 'BAJA' | 'ESTABLE' = 'ESTABLE';
      if (variacionLitros > 0) tendencia = 'SUBE';
      else if (variacionLitros < 0) tendencia = 'BAJA';

      let diagnostico = '';
      if (tendencia === 'BAJA') {
        diagnostico = `Descenso de producción: bajó ${Math.abs(variacionPorcentaje)}% (${variacionLitros} Lts/d de promedio).`;
      } else if (tendencia === 'SUBE') {
        diagnostico = `Aumento productivo: subió +${variacionPorcentaje}% (+${variacionLitros} Lts/d de promedio).`;
      } else {
        diagnostico = `Producción estable sin fluctuaciones de volumen.`;
      }

      const alertas: string[] = [];
      if (variacionPorcentaje <= -10) {
        alertas.push(`Caída de producción > 10%`);
      }
      if (promedioQ2 < 100 && promedioQ2 > 0) {
        alertas.push('Volumen crítico menor a 100 Lts');
      }

      // Resumen de calidad Lactoscan por finca (solo si MOD_CALIDAD_LECHE está activo)
      let calidad: FincaCalidadResumen | undefined;
      if (hasCalidad) {
        const exList = examenesPorFincaMap.get(f.id) || [];
        const avgOf = (vals: Array<number | null | undefined>) => {
          const valid = vals.filter((v): v is number => v != null && !Number.isNaN(Number(v))).map(Number);
          if (valid.length === 0) return null;
          return Number((valid.reduce((s, v) => s + v, 0) / valid.length).toFixed(2));
        };
        const fueraDeRangoCount = exList.filter((e) => e.fueraDeRango).length;
        const conAguaCount = exList.filter((e) => (e.aguaAdicionadaPct ?? 0) > 0).length;
        const aguaProm = avgOf(exList.map((e) => e.aguaAdicionadaPct));

        calidad = {
          totalPruebas: exList.length,
          fueraDeRangoCount,
          conAguaCount,
          grasaProm: avgOf(exList.map((e) => e.grasaPct)),
          proteinaProm: avgOf(exList.map((e) => e.proteinaPct)),
          densidadProm: avgOf(exList.map((e) => e.densidad)),
          aguaProm,
        };

        if (conAguaCount > 0 && tendencia === 'SUBE') {
          alertas.push(`Subió volumen + Agua añadida (${aguaProm ?? 0}%)`);
        } else if (conAguaCount > 0) {
          alertas.push(`Agua añadida detectada (${aguaProm ?? 0}%)`);
        }

        if (fueraDeRangoCount > 0 && tendencia === 'BAJA') {
          alertas.push(`Caída de litros + ${fueraDeRangoCount} prueba(s) fuera de rango`);
        } else if (fueraDeRangoCount > 0) {
          alertas.push(`${fueraDeRangoCount} prueba(s) Lactoscan fuera de rango`);
        }
      }

      return {
        fincaId: f.id,
        fincaNombre: f.nombre,
        propietario: f.propietarioNombre || 'Productor Registrado',
        rutaNombre: f.rutaNombre || 'Ruta no asignada',
        rutaId: f.rutaId,
        promedioQ1,
        promedioQ2,
        totalLitrosQ1,
        totalLitrosQ2,
        variacionLitros,
        variacionPorcentaje,
        tendencia,
        diagnostico,
        alertas,
        calidad,
      };
    });
  }, [fincasFiltradasPorRuta, recolecciones, rangosEvaluacion, hasCalidad, examenesPorFincaMap]);

  const tablaFiltrada = useMemo(() => {
    if (filtroTendencia === 'TODOS') return tablaEvolucion;
    if (filtroTendencia === 'ALERTA_CALIDAD') {
      return tablaEvolucion.filter(
        (r) => (r.calidad?.fueraDeRangoCount ?? 0) > 0 || (r.calidad?.conAguaCount ?? 0) > 0
      );
    }
    return tablaEvolucion.filter((r) => r.tendencia === filtroTendencia);
  }, [tablaEvolucion, filtroTendencia]);

  // Totales y KPIs de la comparativa de 15 días
  const resumenGeneral = useMemo(() => {
    const totalPromedioQ1 = tablaEvolucion.reduce((acc, r) => acc + r.promedioQ1, 0);
    const totalPromedioQ2 = tablaEvolucion.reduce((acc, r) => acc + r.promedioQ2, 0);
    const varTotalLts = totalPromedioQ2 - totalPromedioQ1;
    const varTotalPct = totalPromedioQ1 > 0 ? Number(((varTotalLts / totalPromedioQ1) * 100).toFixed(1)) : 0;

    const cantSube = tablaEvolucion.filter((r) => r.tendencia === 'SUBE').length;
    const cantBaja = tablaEvolucion.filter((r) => r.tendencia === 'BAJA').length;
    const cantEstable = tablaEvolucion.filter((r) => r.tendencia === 'ESTABLE').length;
    const cantAlertasCalidad = tablaEvolucion.filter(
      (r) => (r.calidad?.fueraDeRangoCount ?? 0) > 0 || (r.calidad?.conAguaCount ?? 0) > 0
    ).length;

    return {
      totalPromedioQ1,
      totalPromedioQ2,
      varTotalLts,
      varTotalPct,
      cantSube,
      cantBaja,
      cantEstable,
      cantAlertasCalidad,
    };
  }, [tablaEvolucion]);

  // =========================================================================
  // RECOMENDADOR INTELIGENTE DE CAMIÓN (SOLO CUANDO SE FILTRA UNA RUTA)
  // =========================================================================
  const recomendacionFlota = useMemo(() => {
    if (!rutaFiltroId) return null;
    const litrosRequeridos = resumenGeneral.totalPromedioQ2;
    if (litrosRequeridos === 0 || camiones.length === 0) return null;

    const enTallerSet = new Set<number>();
    mantenimientos.forEach((m) => {
      const est = (m.estado || '').toUpperCase();
      if (est === 'EN_PROCESO' || est === 'EN_TALLER' || est === 'PENDIENTE') {
        enTallerSet.add(m.camionId);
      }
    });

    const disponibles = camiones.filter((c) => c.activo && !enTallerSet.has(c.id));
    const descartadosPorTaller = camiones.filter((c) => enTallerSet.has(c.id));

    let mejorCamion: CamionDto | null = null;
    let mejorDiferencia = Number.MAX_SAFE_INTEGER;

    disponibles.forEach((c) => {
      const cap = c.capacidadLitros || 0;
      if (cap >= litrosRequeridos) {
        const diff = cap - litrosRequeridos;
        if (diff < mejorDiferencia) {
          mejorDiferencia = diff;
          mejorCamion = c;
        }
      }
    });

    if (!mejorCamion && disponibles.length > 0) {
      mejorCamion = disponibles.reduce((prev, curr) =>
        (curr.capacidadLitros || 0) > (prev.capacidadLitros || 0) ? curr : prev
      );
    }

    const capacidadOptima = mejorCamion ? (mejorCamion.capacidadLitros || 0) : 0;
    const aprovechamiento = capacidadOptima > 0 ? Math.round((litrosRequeridos / capacidadOptima) * 100) : 0;
    const esSobrecarga = litrosRequeridos > capacidadOptima;

    return {
      mejorCamion,
      litrosRequeridos,
      aprovechamiento,
      esSobrecarga,
      disponiblesCount: disponibles.length,
      descartadosPorTaller,
    };
  }, [rutaFiltroId, resumenGeneral.totalPromedioQ2, camiones, mantenimientos]);

  // Exportar a Excel
  const exportarAExcel = () => {
    const datos = tablaFiltrada.map((r) => {
      const base: Record<string, any> = {
        'Finca': r.fincaNombre,
        'Propietario': r.propietario,
        'Ruta Logística': r.rutaNombre,
        'Promedio 1ra Quincena (Lts/d)': r.promedioQ1,
        'Promedio 2da Quincena (Lts/d)': r.promedioQ2,
        'Variación Diaria (Litros)': r.variacionLitros,
        'Variación Quincenal (%)': `${r.variacionPorcentaje}%`,
        'Tendencia': r.tendencia,
      };
      if (hasCalidad) {
        base['Pruebas Lactoscan'] = r.calidad?.totalPruebas ?? 0;
        base['Fuera de Rango'] = r.calidad?.fueraDeRangoCount ?? 0;
        base['Grasa Prom. (%)'] = r.calidad?.grasaProm ?? '—';
        base['Proteína Prom. (%)'] = r.calidad?.proteinaProm ?? '—';
        base['Densidad Prom.'] = r.calidad?.densidadProm ?? '—';
        base['Agua Añadida Prom. (%)'] = r.calidad?.aguaProm ?? '—';
      }
      base['Diagnóstico'] = r.diagnostico;
      base['Alertas'] = r.alertas.join('; ') || 'Normal';
      return base;
    });

    const ws = XLSX.utils.json_to_sheet(datos);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Evolucion15Dias');
    XLSX.writeFile(wb, `Evolucion_Fincas_Quincenal_${mesSeleccionado}.xlsx`);
  };

  // Columnas para DataTable
  const columns: ColumnDef<FincaEvolucionRow>[] = [
    {
      header: 'Finca & Productor',
      accessorKey: 'fincaNombre',
      sortable: true,
      cell: (row) => (
        <div>
          <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '13px' }}>{row.fincaNombre}</div>
          <div style={{ fontSize: '11px', color: '#64748b' }}>{row.propietario}</div>
        </div>
      ),
    },
    {
      header: 'Ruta Asignada',
      accessorKey: 'rutaNombre',
      sortable: true,
      cell: (row) => (
        <span
          className="badge"
          style={{
            background: row.rutaId ? '#eff6ff' : '#f1f5f9',
            color: row.rutaId ? '#1d4ed8' : '#64748b',
            border: `1px solid ${row.rutaId ? '#bfdbfe' : '#cbd5e1'}`,
            fontSize: '11px',
            fontWeight: 700,
          }}
        >
          {row.rutaNombre}
        </span>
      ),
    },
    {
      header: rangosEvaluacion.etiquetaP1,
      accessorKey: 'promedioQ1',
      sortable: true,
      cell: (row) => (
        <div style={{ textAlign: 'right', fontWeight: 800, color: '#0f172a', fontSize: '13px' }}>
          {row.promedioQ1.toLocaleString()} <small style={{ color: '#64748b' }}>Lts/d</small>
        </div>
      ),
    },
    {
      header: rangosEvaluacion.etiquetaP2,
      accessorKey: 'promedioQ2',
      sortable: true,
      cell: (row) => (
        <div style={{ textAlign: 'right', fontWeight: 800, color: '#0284c7', fontSize: '13px' }}>
          {row.promedioQ2.toLocaleString()} <small style={{ color: '#64748b' }}>Lts/d</small>
        </div>
      ),
    },
    {
      header: 'Variación & Tendencia',
      accessorKey: 'variacionPorcentaje',
      sortable: true,
      cell: (row) => {
        const esBaja = row.variacionLitros < 0;
        const esSube = row.variacionLitros > 0;
        const color = esBaja ? '#dc2626' : esSube ? '#059669' : '#64748b';
        const bg = esBaja ? '#fef2f2' : esSube ? '#ecfdf5' : '#f8fafc';
        const border = esBaja ? '#fecaca' : esSube ? '#a7f3d0' : '#e2e8f0';

        return (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <span
              style={{
                fontSize: '11.5px',
                fontWeight: 800,
                color,
                background: bg,
                border: `1px solid ${border}`,
                padding: '3px 8px',
                borderRadius: '6px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              {esBaja ? (
                <>
                  <TrendingDown className="w-3.5 h-3.5" />
                  <span>Bajó {Math.abs(row.variacionPorcentaje)}% ({row.variacionLitros.toLocaleString()} Lts/d)</span>
                </>
              ) : esSube ? (
                <>
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Subió +{row.variacionPorcentaje}% (+{row.variacionLitros.toLocaleString()} Lts/d)</span>
                </>
              ) : (
                <span>Estable (0.0%)</span>
              )}
            </span>
          </div>
        );
      },
    },
    ...(hasCalidad
      ? [
          {
            header: 'Calidad (Lactoscan)',
            accessorKey: 'calidad' as keyof FincaEvolucionRow,
            cell: (row: FincaEvolucionRow) => {
              const c = row.calidad;
              if (!c || c.totalPruebas === 0) {
                return <span className="text-[11px] text-slate-400 font-medium">Sin pruebas</span>;
              }
              const tieneAlerta = c.fueraDeRangoCount > 0 || c.conAguaCount > 0;
              return (
                <div className="space-y-1">
                  <div className="flex items-center gap-1 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1 text-[10.5px] font-extrabold px-2 py-0.5 rounded-full border ${
                        tieneAlerta
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      {tieneAlerta ? (
                        <>
                          <AlertTriangle className="w-3 h-3" />
                          {c.conAguaCount > 0
                            ? `Agua ${c.aguaProm ?? 0}%`
                            : `${c.fueraDeRangoCount} fuera rango`}
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3 h-3" /> En rango ({c.totalPruebas})
                        </>
                      )}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-slate-500 font-mono whitespace-nowrap">
                    G:{c.grasaProm != null ? `${c.grasaProm}%` : '—'} · P:{c.proteinaProm != null ? `${c.proteinaProm}%` : '—'} · {c.totalPruebas} prb
                  </div>
                </div>
              );
            },
          },
        ]
      : []),
    {
      header: 'Diagnóstico Quincenal',
      accessorKey: 'diagnostico',
      cell: (row) => (
        <div style={{ fontSize: '11px', color: '#475569', maxWidth: '280px' }}>
          {row.diagnostico}
          {row.alertas.length > 0 && (
            <div style={{ marginTop: '2px' }}>
              {row.alertas.map((a, i) => (
                <span
                  key={i}
                  style={{
                    display: 'inline-block',
                    background: '#fef2f2',
                    color: '#dc2626',
                    fontSize: '10px',
                    fontWeight: 700,
                    padding: '1px 6px',
                    borderRadius: '4px',
                    marginRight: '4px',
                    marginTop: '2px',
                    border: '1px solid #fecaca',
                  }}
                >
                  <AlertTriangle className="w-2.5 h-2.5 inline mr-1" />
                  {a}
                </span>
              ))}
            </div>
          )}
        </div>
      ),
    },
    {
      header: 'Tendencia',
      accessorKey: 'fincaId',
      cell: (row) => (
        <button
          type="button"
          onClick={() => setFincaDetalleModal(row)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 hover:border-blue-300 transition cursor-pointer whitespace-nowrap"
          title="Ver evolución diaria de litros y calidad Lactoscan"
        >
          <BarChart3 className="w-3.5 h-3.5" />
          Ver
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      {/* HEADER COMPACTO */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 m-0">
            <TrendingUp className="w-5 h-5 text-blue-600" />
            Evolución y Rendimiento de Fincas
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 mb-0">
            Comparativa quincenal de promedio diario para detectar alzas o caídas de producción por finca y ruta.
          </p>
        </div>

        <button
          type="button"
          onClick={exportarAExcel}
          className="h-9 px-3.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
        >
          <FileSpreadsheet className="w-4 h-4" /> Exportar Excel
        </button>
      </div>

      {/* BARRA COMPACTA DE FILTROS */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-xs">
        <div className="flex flex-wrap items-end gap-3">
          {/* Selector de Modo */}
          <div>
            <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
              <Calendar className="w-3.5 h-3.5 inline text-blue-600 mr-1" /> Modo
            </label>
            <div className="inline-flex bg-slate-100 rounded-lg p-0.5 gap-0.5">
              {([
                { id: 'SEMANA_OPERATIVA', label: 'Semana Operativa' },
                { id: 'MES_QUINCENAS', label: 'Mes Calendario' },
                { id: 'PERSONALIZADO_15', label: 'Rango Libre' },
              ] as const).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setModo(item.id)}
                  className={`px-3 py-1.5 text-xs rounded-md transition cursor-pointer ${
                    modo === item.id
                      ? 'bg-white text-blue-700 font-extrabold shadow-xs'
                      : 'text-slate-600 font-semibold hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Selector dependiente del modo */}
          {modo === 'SEMANA_OPERATIVA' ? (
            <div className="flex-1 min-w-[260px]">
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                Semana Evaluada
              </label>
              <SearchableSelect
                options={semanas.map((s) => {
                  const sId = String(s.id || (s as any).Id);
                  const isAct = String(s.estado || (s as any).Estado || '').toUpperCase() === 'ABIERTO';
                  const cod = s.codigo || (s as any).Codigo || `Semana #${sId}`;
                  return { value: sId, label: `${cod} ${isAct ? '★ Activa' : ''}` };
                })}
                value={semanaSeleccionadaId || (cicloActivo?.id ? String(cicloActivo.id) : '')}
                onChange={(val) => setSemanaSeleccionadaId(val || '')}
                placeholder="Seleccionar semana..."
                searchPlaceholder="Buscar semana..."
              />
            </div>
          ) : modo === 'MES_QUINCENAS' ? (
            <div className="w-[170px]">
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Mes</label>
              <input
                type="month"
                value={mesSeleccionado}
                onChange={(e) => setMesSeleccionado(e.target.value)}
                className="w-full h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-800 bg-white"
              />
            </div>
          ) : (
            <div className="flex items-end gap-2">
              <div className="w-[145px]">
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Fecha Fin</label>
                <input
                  type="date"
                  value={fechaFinCustom}
                  onChange={(e) => setFechaFinCustom(e.target.value)}
                  className="w-full h-[38px] px-2.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-800 bg-white"
                />
              </div>
              <div className="w-[165px]">
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Bloque</label>
                <SearchableSelect
                  options={[
                    { value: '15', label: '15 Días (Quincenal)' },
                    { value: '7', label: '7 Días (Semanal)' },
                    { value: '30', label: '30 Días (Mensual)' },
                  ]}
                  value={String(diasPersonalizado)}
                  onChange={(val) => setDiasPersonalizado(Number(val || 15))}
                  placeholder="15 Días"
                  searchPlaceholder="Buscar..."
                />
              </div>
            </div>
          )}

          {/* Filtrar por Ruta Logística */}
          <div className="flex-1 min-w-[240px]">
            <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
              <Layers className="w-3.5 h-3.5 inline text-blue-600 mr-1" /> Ruta Logística
            </label>
            <SearchableSelect
              options={rutasOptions}
              value={rutaFiltroId}
              onChange={(val) => setRutaFiltroId(String(val || ''))}
              placeholder="Todas las rutas..."
              style={{ width: '100%' }}
            />
          </div>
        </div>
      </div>

      {/* KPIs COMPACTOS (ALZA, DESCENSO Y CALIDAD CLICABLES PARA FILTRAR) */}
      <div className={`grid grid-cols-2 ${hasCalidad ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-3`}>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500 uppercase truncate" title={rangosEvaluacion.etiquetaP1}>
            {rangosEvaluacion.etiquetaP1}
          </div>
          <div className="text-xl font-black text-slate-900 font-mono mt-0.5">
            {resumenGeneral.totalPromedioQ1.toLocaleString()} <span className="text-xs font-bold text-slate-500">L/d</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Promedio bloque anterior</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-xs">
          <div className="text-[11px] font-bold text-sky-700 uppercase truncate" title={rangosEvaluacion.etiquetaP2}>
            {rangosEvaluacion.etiquetaP2}
          </div>
          <div className="text-xl font-black text-sky-700 font-mono mt-0.5">
            {resumenGeneral.totalPromedioQ2.toLocaleString()} <span className="text-xs font-bold text-slate-500">L/d</span>
          </div>
          <div className={`text-[11px] font-bold mt-0.5 ${resumenGeneral.varTotalLts >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {resumenGeneral.varTotalLts >= 0 ? '▲ Subió' : '▼ Bajó'} {Math.abs(resumenGeneral.varTotalPct)}% ({resumenGeneral.varTotalLts > 0 ? '+' : ''}{resumenGeneral.varTotalLts.toLocaleString()} L/d)
          </div>
        </div>

        <button
          type="button"
          onClick={() => setFiltroTendencia((prev) => (prev === 'BAJA' ? 'TODOS' : 'BAJA'))}
          title="Clic para filtrar solo fincas en descenso"
          className={`text-left rounded-xl px-4 py-3 border shadow-xs transition cursor-pointer ${
            filtroTendencia === 'BAJA'
              ? 'bg-rose-50 border-rose-400 ring-2 ring-rose-200'
              : 'bg-white border-slate-200 hover:border-rose-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-rose-700 uppercase">Fincas en Descenso</span>
            <TrendingDown className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-xl font-black text-rose-700 font-mono mt-0.5">
            {resumenGeneral.cantBaja} <span className="text-xs font-bold text-slate-500">de {tablaEvolucion.length}</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {filtroTendencia === 'BAJA' ? 'Filtro activo · clic para quitar' : 'Clic para filtrar caídas'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFiltroTendencia((prev) => (prev === 'SUBE' ? 'TODOS' : 'SUBE'))}
          title="Clic para filtrar solo fincas en alza"
          className={`text-left rounded-xl px-4 py-3 border shadow-xs transition cursor-pointer ${
            filtroTendencia === 'SUBE'
              ? 'bg-emerald-50 border-emerald-400 ring-2 ring-emerald-200'
              : 'bg-white border-slate-200 hover:border-emerald-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-emerald-700 uppercase">Fincas en Alza</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-xl font-black text-emerald-700 font-mono mt-0.5">
            {resumenGeneral.cantSube} <span className="text-xs font-bold text-slate-500">de {tablaEvolucion.length}</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {filtroTendencia === 'SUBE' ? 'Filtro activo · clic para quitar' : 'Clic para filtrar alzas'}
          </div>
        </button>

        {hasCalidad && (
          <button
            type="button"
            onClick={() => setFiltroTendencia((prev) => (prev === 'ALERTA_CALIDAD' ? 'TODOS' : 'ALERTA_CALIDAD'))}
            title="Clic para filtrar fincas con alertas de calidad Lactoscan"
            className={`text-left rounded-xl px-4 py-3 border shadow-xs transition cursor-pointer ${
              filtroTendencia === 'ALERTA_CALIDAD'
                ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-200'
                : 'bg-white border-slate-200 hover:border-indigo-300'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-indigo-700 uppercase">Alertas Calidad</span>
              <FlaskConical className="w-4 h-4 text-indigo-600" />
            </div>
            <div className="text-xl font-black text-indigo-700 font-mono mt-0.5">
              {resumenGeneral.cantAlertasCalidad}{' '}
              <span className="text-xs font-bold text-slate-500">finca(s)</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {filtroTendencia === 'ALERTA_CALIDAD'
                ? 'Filtro activo · clic para quitar'
                : 'Fuera de rango o agua'}
            </div>
          </button>
        )}
      </div>

      {/* RECOMENDADOR COMPACTO DE CISTERNA (SOLO CON RUTA SELECCIONADA) */}
      {recomendacionFlota && (
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <Truck className="w-4 h-4" />
            </div>
            <div className="text-xs">
              <div className="font-extrabold text-slate-900 flex items-center gap-1.5 flex-wrap">
                <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                <span>Cisterna recomendada para esta ruta:</span>
                <span className="text-emerald-800">
                  {((recomendacionFlota.mejorCamion as any)?.marcaModelo || recomendacionFlota.mejorCamion?.marca || 'Unidad Cisterna')} · {recomendacionFlota.mejorCamion?.placa || 'N/A'}
                </span>
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                Capacidad: <strong>{(recomendacionFlota.mejorCamion?.capacidadLitros || 0).toLocaleString()} L</strong> · Ocupación estimada:{' '}
                <strong className={recomendacionFlota.esSobrecarga ? 'text-rose-700' : 'text-emerald-700'}>
                  {recomendacionFlota.aprovechamiento}%
                </strong>
                {recomendacionFlota.esSobrecarga && (
                  <span className="ml-2 text-rose-700 font-bold">
                    ⚠️ Excede la capacidad de la cisterna ({resumenGeneral.totalPromedioQ2.toLocaleString()} L/d)
                  </span>
                )}
              </div>
            </div>
          </div>

          {recomendacionFlota.descartadosPorTaller.length > 0 && (
            <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-900 px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5 text-amber-700" />
              En taller: {recomendacionFlota.descartadosPorTaller.map((c) => c.placa).join(', ')}
            </div>
          )}
        </div>
      )}

      {/* TABLA DE DETALLE EVOLUTIVO */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="m-0 text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <Landmark className="w-4 h-4 text-blue-600" />
              Detalle Evolutivo por Finca ({tablaFiltrada.length} de {fincasActivas.length} activas)
            </h3>
            {filtroTendencia !== 'TODOS' && (
              <button
                type="button"
                onClick={() => setFiltroTendencia('TODOS')}
                className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
              >
                Filtro:{' '}
                {filtroTendencia === 'BAJA'
                  ? 'En Descenso'
                  : filtroTendencia === 'SUBE'
                    ? 'En Alza'
                    : 'Alertas de Calidad'}{' '}
                ×
              </button>
            )}
          </div>
        </div>

        <DataTable
          data={tablaFiltrada}
          columns={columns}
          isLoading={loadingFincas || loadingRecolecciones || (hasCalidad && loadingExamenes)}
          searchPlaceholder="Buscar finca, propietario o ruta..."
          exportFileName={`evolucion_fincas_${mesSeleccionado}`}
          searchFilter={(row, term) =>
            Boolean(
              row.fincaNombre.toLowerCase().includes(term) ||
              row.propietario.toLowerCase().includes(term) ||
              row.rutaNombre.toLowerCase().includes(term)
            )
          }
        />
      </div>

      {/* MODAL DE TENDENCIA DIARIA + CALIDAD LACTOSCAN POR FINCA */}
      {fincaDetalleModal && (
        <TendenciaFincaModal
          finca={fincaDetalleModal}
          fechaInicio={rangosEvaluacion.p1Inicio}
          fechaFin={rangosEvaluacion.p2Fin}
          etiquetaP1={rangosEvaluacion.etiquetaP1}
          etiquetaP2={rangosEvaluacion.etiquetaP2}
          hasCalidad={hasCalidad}
          recoleccionesDiarias={Array.from(
            recoleccionesPorFincaMap.get(fincaDetalleModal.fincaId)?.entries() || []
          ).map(([fecha, litros]): DiaRecoleccionItem => ({ fecha, litros }))}
          examenes={examenesPorFincaMap.get(fincaDetalleModal.fincaId) || []}
          onClose={() => setFincaDetalleModal(null)}
        />
      )}
    </div>
  );
};
