import React, { useState, useMemo, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import html2canvas from 'html2canvas';
import Swal from 'sweetalert2';
import { toast } from 'sonner';
import { apiClient } from '@/api/client';
import { sistemaApi } from '@/api/sistema.api';
import { catalogosApi } from '@/api/catalogos.api';
import { finanzasApi } from '@/api/finanzas.api';
import { SearchableSelect, type SelectOption } from '@/components/common/SearchableSelect';
import { useAuthStore } from '@/stores/authStore';
import { useModulePermissions } from '@/hooks/useModulePermissions';

/** Limpia etiquetas y textos automáticos generados por el sistema para mostrar solo observaciones reales del chofer/usuario. */
const limpiarObservacionFinca = (raw?: string | null): string => {
  if (!raw) return '';
  return raw
    .replace(/\[ENTRADA\s+TERCERO\]/gi, '')
    .replace(/\[ORIGEN_(M[OÓ]VIL|PLANIFICACION)\]/gi, '')
    .replace(/\[RUTAS:[^\]]+\]/gi, '')
    .replace(/\[LOCAL:[^\]]+\]/gi, '')
    .replace(/\[\s*BUFAL[AO]\s*\]/gi, '')
    .replace(/\bBUFAL[AO]\b/gi, '')
    .replace(/Asignada en inicio de ruta/gi, '')
    .replace(/Recepci[^\s]*n directa en Receptor[^\s]*/gi, '')
    .replace(/Viaje iniciado por el chofer/gi, '')
    .replace(/Descarga en Receptor[^\s]* desde Viaje #\d+/gi, '')
    .replace(/Entrega y recepci[^\s]*n registrada mediante Carga Masiva[^.]*\.?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
};

export type TipoReporteOficial =
  | 'DIARIOS'
  | 'RECEPTORIAS'
  | 'FINCAS'
  | 'CHOFERES'
  | 'BANCOS'
  | 'RELACION_PAGOS_COMPANIAS'
  | 'RELACION_CHOFER';

const CATALOGO_REPORTES: {
  value: TipoReporteOficial;
  label: string;
  shortLabel: string;
  icon: string;
  grupo: 'OPERACION' | 'FINANZAS';
  desc: string;
}[] = [
  { value: 'DIARIOS', label: '1. DIARIOS', shortLabel: 'Diarios', icon: 'fa-calendar-days', grupo: 'OPERACION', desc: 'Resumen diario de entradas y entregas' },
  { value: 'RECEPTORIAS', label: '2. RECEPTORIAS', shortLabel: 'Receptorías', icon: 'fa-warehouse', grupo: 'OPERACION', desc: 'Entregas filtradas por planta o receptoría' },
  { value: 'FINCAS', label: '3. FINCAS', shortLabel: 'Fincas', icon: 'fa-cow', grupo: 'OPERACION', desc: 'Producción individual y comparativa de fincas' },
  { value: 'CHOFERES', label: '4. CHOFERES', shortLabel: 'Choferes', icon: 'fa-user-tie', grupo: 'OPERACION', desc: 'Balance diario de diferencias por chofer' },
  { value: 'RELACION_CHOFER', label: '7. RELACIÓN CHOFER', shortLabel: 'Relación Chofer', icon: 'fa-truck-arrow-right', grupo: 'OPERACION', desc: 'Merma total por fechas, viajes y comparativo' },
  { value: 'BANCOS', label: '5. BANCOS / RELACIÓN DE PAGOS A FINCAS', shortLabel: 'Bancos / Pagos Fincas', icon: 'fa-building-columns', grupo: 'FINANZAS', desc: 'Nómina bancaria y pagos semanales a productores' },
  { value: 'RELACION_PAGOS_COMPANIAS', label: '6. RELACIÓN DE PAGOS DE COMPAÑÍAS', shortLabel: 'Pagos Compañías', icon: 'fa-building-wheat', grupo: 'FINANZAS', desc: 'Facturación y cobranza por compañía' },
];

function formatearNumero(val: number | string | undefined | null, decimales: number = 0): string {
  const n = Number(val || 0);
  if (isNaN(n)) return '0';
  return n.toLocaleString('es-VE', {
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
  });
}

function formatearFechaLocal(fechaStr: string | undefined | null): string {
  if (!fechaStr) return '-';
  const clean = String(fechaStr).split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return clean;
}

export const ReportesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((state) => state.user);
  const { canEdit: canEditReportes } = useModulePermissions('REPORTES');
  const esChofer = (currentUser?.rol || '').toUpperCase() === 'CHOFER';
  const hasBufala = useAuthStore((state) => state.hasTenantModule('MOD_LECHE_BUFALA'));

  const catalogosDisponibles = useMemo(() => {
    if (esChofer) {
      return CATALOGO_REPORTES.filter((r) =>
        ['DIARIOS', 'RECEPTORIAS', 'FINCAS', 'CHOFERES', 'RELACION_CHOFER'].includes(r.value)
      );
    }
    return CATALOGO_REPORTES;
  }, [esChofer]);

  // Ciclo Operativo Activo (1:1 V2_3_11_26)
  const { data: cicloActivo } = useQuery({
    queryKey: ['ciclo-activo-reportes'],
    queryFn: async () => {
      try {
        const res = await apiClient.get<any>('/ciclos/activo');
        return res.data;
      } catch {
        return null;
      }
    },
    staleTime: 1000 * 60 * 10,
  });

  // Lista de semanas operativas para selector rápido
  const { data: ciclosLista = [] } = useQuery<any[]>({
    queryKey: ['ciclos-semanas-reportes'],
    queryFn: () => finanzasApi.getCiclos(),
    staleTime: 1000 * 60 * 10,
  });

  // Estados de Filtros Principales (inicializados por el ciclo operativo activo)
  const [tipoReporte, setTipoReporte] = useState<TipoReporteOficial>('DIARIOS');
  const [cicloSeleccionadoId, setCicloSeleccionadoId] = useState<string>('');
  const [fechaInicio, setFechaInicio] = useState<string>('');
  const [fechaFin, setFechaFin] = useState<string>('');
  const [tasaManual, setTasaManual] = useState<string>('');
  const fechasEditadasManualRef = useRef<boolean>(false);

  const formatLocalYMD = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // Sincronizar fechas con el ciclo operativo activo (sin sobrescribir si el usuario ya eligió fechas a su gusto)
  useEffect(() => {
    if (fechasEditadasManualRef.current) return;
    if (cicloActivo?.fechaInicio && cicloActivo?.fechaFin) {
      if (cicloActivo.id) setCicloSeleccionadoId(String(cicloActivo.id));
      setFechaInicio(String(cicloActivo.fechaInicio).split('T')[0]);
      setFechaFin(String(cicloActivo.fechaFin).split('T')[0]);
    } else {
      const hoy = new Date();
      const diaSemana = hoy.getDay(); // 0=Dom, 1=Lun, 2=Mar, 3=Mie, 4=Jue, 5=Vie, 6=Sab
      const diffDias = diaSemana >= 2 ? diaSemana - 2 : diaSemana + 5;
      const martes = new Date(hoy);
      martes.setDate(hoy.getDate() - diffDias);
      const lunes = new Date(martes);
      lunes.setDate(martes.getDate() + 6);
      setFechaInicio(formatLocalYMD(martes));
      setFechaFin(formatLocalYMD(lunes));
    }
  }, [cicloActivo]);

  const [presetPeriodo, setPresetPeriodo] = useState<'SEMANA_ACTIVA' | 'HOY' | 'ULT7' | 'MES_ACTUAL' | 'MES_PASADO' | 'ANIO_ACTUAL' | 'MANUAL'>('SEMANA_ACTIVA');

  const aplicarPresetPeriodo = (preset: 'SEMANA_ACTIVA' | 'HOY' | 'ULT7' | 'MES_ACTUAL' | 'MES_PASADO' | 'ANIO_ACTUAL') => {
    const hoy = new Date();
    setPresetPeriodo(preset);
    if (preset === 'SEMANA_ACTIVA') {
      fechasEditadasManualRef.current = false;
      if (cicloActivo?.fechaInicio && cicloActivo?.fechaFin) {
        setCicloSeleccionadoId(cicloActivo.id ? String(cicloActivo.id) : '');
        setFechaInicio(String(cicloActivo.fechaInicio).split('T')[0]);
        setFechaFin(String(cicloActivo.fechaFin).split('T')[0]);
        return;
      }
      const d = new Date();
      const day = d.getDay();
      const diffToTuesday = (day - 2 + 7) % 7;
      const martes = new Date(d);
      martes.setDate(d.getDate() - diffToTuesday);
      const lunes = new Date(martes);
      lunes.setDate(martes.getDate() + 6);
      setCicloSeleccionadoId('');
      setFechaInicio(formatLocalYMD(martes));
      setFechaFin(formatLocalYMD(lunes));
      return;
    }

    fechasEditadasManualRef.current = true;
    setCicloSeleccionadoId('');
    if (preset === 'HOY') {
      const ymd = formatLocalYMD(hoy);
      setFechaInicio(ymd);
      setFechaFin(ymd);
    } else if (preset === 'ULT7') {
      const ini = new Date(hoy);
      ini.setDate(hoy.getDate() - 6);
      setFechaInicio(formatLocalYMD(ini));
      setFechaFin(formatLocalYMD(hoy));
    } else if (preset === 'MES_ACTUAL') {
      const ini = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
      setFechaInicio(formatLocalYMD(ini));
      setFechaFin(formatLocalYMD(hoy));
    } else if (preset === 'MES_PASADO') {
      const ini = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
      const fin = new Date(hoy.getFullYear(), hoy.getMonth(), 0);
      setFechaInicio(formatLocalYMD(ini));
      setFechaFin(formatLocalYMD(fin));
    } else if (preset === 'ANIO_ACTUAL') {
      const ini = new Date(hoy.getFullYear(), 0, 1);
      setFechaInicio(formatLocalYMD(ini));
      setFechaFin(formatLocalYMD(hoy));
    }
  };

  const handleSeleccionarSemanaReporte = (val: string) => {
    setCicloSeleccionadoId(val);
    if (!val) {
      setPresetPeriodo('MANUAL');
      return;
    }
    const found = ciclosLista.find((c: any) => String(c.id ?? c.Id) === val);
    if (found) {
      fechasEditadasManualRef.current = true;
      setPresetPeriodo(cicloActivo?.id && String(cicloActivo.id) === val ? 'SEMANA_ACTIVA' : 'MANUAL');
      const fi = found.fechaInicio ?? found.FechaInicio;
      const ff = found.fechaFin ?? found.FechaFin;
      if (fi) setFechaInicio(String(fi).split('T')[0]);
      if (ff) setFechaFin(String(ff).split('T')[0]);
    }
  };

  const limpiarFiltrosReportes = () => {
    fechasEditadasManualRef.current = false;
    setPresetPeriodo('SEMANA_ACTIVA');
    setFinca1Id('');
    setFinca2Id('');
    setCompaniaId('');
    if (!esChofer) setChoferId('');
    setBancoId('');
    setTasaManual('');
    setFiltroServicioCompania('TODOS');
    setFiltroEnVivoChoferes('');
    if (cicloActivo?.fechaInicio && cicloActivo?.fechaFin) {
      setCicloSeleccionadoId(cicloActivo.id ? String(cicloActivo.id) : '');
      setFechaInicio(String(cicloActivo.fechaInicio).split('T')[0]);
      setFechaFin(String(cicloActivo.fechaFin).split('T')[0]);
    } else {
      setCicloSeleccionadoId('');
    }
  };

  // Subfiltros contextuales
  const [finca1Id, setFinca1Id] = useState<string>('');
  const [finca2Id, setFinca2Id] = useState<string>('');
  const [companiaId, setCompaniaId] = useState<string>('');
  const [choferId, setChoferId] = useState<string>(() => (esChofer && currentUser?.id ? String(currentUser.id) : ''));
  const [bancoId, setBancoId] = useState<string>('');

  // Estados interactivos para Reporte Fincas
  const [mostrarAdelanto, setMostrarAdelanto] = useState<boolean>(false);
  const [adelantosManuales, setAdelantosManuales] = useState<Record<number, number>>({});
  const [mostrarConsolidadoManual, setMostrarConsolidadoManual] = useState<boolean>(false);

  // Estados para Relación Compañías
  const [filtroServicioCompania, setFiltroServicioCompania] = useState<'TODOS' | 'TRANSPORTE' | 'RUTA'>('TODOS');
  const [modalEntregasCompania, setModalEntregasCompania] = useState<any | null>(null);
  const [modalHistorialPrecios, setModalHistorialPrecios] = useState<boolean>(false);

  // Estado para Relación Chofer
  const [filtroEnVivoChoferes, setFiltroEnVivoChoferes] = useState<string>('');

  // Estado para Pagos en Bancos
  const [pagosMarcados, setPagosMarcados] = useState<Record<number, boolean>>({});
  const [reciboModal, setReciboModal] = useState<any | null>(null);

  // Contenedor principal para captura unificada / impresión
  const contenedorRef = useRef<HTMLDivElement>(null);

  // Queries de Catálogos (solo fincas activas para no mostrar registros inactivos sin movimiento)
  const { data: fincas = [] } = useQuery({
    queryKey: ['catalogos-fincas-reportes'],
    queryFn: () => catalogosApi.getFincas(true),
    staleTime: 1000 * 60 * 10,
  });

  const { data: companias = [] } = useQuery({
    queryKey: ['catalogos-companias-reportes'],
    queryFn: () => catalogosApi.getCompanias(false),
    staleTime: 1000 * 60 * 10,
  });

  const { data: choferes = [] } = useQuery({
    queryKey: ['catalogos-choferes-reportes'],
    queryFn: () => catalogosApi.getChoferes(),
    staleTime: 1000 * 60 * 10,
  });

  const { data: bancos = [] } = useQuery({
    queryKey: ['catalogos-bancos-reportes'],
    queryFn: () => catalogosApi.getBancos(),
    staleTime: 1000 * 60 * 10,
  });

  const { data: bcvHoy } = useQuery({
    queryKey: ['bcv-hoy'],
    queryFn: () => sistemaApi.getBcvHoy(),
    staleTime: 1000 * 60 * 5,
  });

  const tasaBcvActiva = useMemo(() => {
    if (tasaManual && !isNaN(parseFloat(tasaManual)) && parseFloat(tasaManual) > 0) {
      return parseFloat(tasaManual);
    }
    return Number(bcvHoy?.tasaDolarBs || bcvHoy?.tasa || 0);
  }, [tasaManual, bcvHoy]);

  // Options para SearchableSelects
  const fincasOptions = useMemo(() => {
    const opts: SelectOption[] = [];
    (fincas || []).forEach((f: any) => {
      const id = f.id ?? f.Id;
      const nom = f.nombre ?? f.Nombre ?? `Finca #${id}`;
      const prop = f.propietarioNombre || f.propietario || f.Propietario || '';
      opts.push({
        value: String(id),
        label: prop ? `${nom} (${prop})` : nom,
        subLabel: prop ? `Propietario: ${prop}` : undefined,
        badge: (hasBufala && f.tipoLeche === 'BUFALA') ? '🐃 BÚFALA' : (hasBufala && f.tieneDosTiposLeche ? 'Dual' : undefined),
      });
    });
    return opts;
  }, [fincas]);

  const companiasOptions = useMemo(() => {
    const opts: SelectOption[] = [];
    companias.forEach((c: any) => {
      opts.push({
        value: String(c.id || c.Id),
        label: `${c.nombre || c.Nombre || c.companiaNombre || c.CompaniaNombre}`,
      });
    });
    return opts;
  }, [companias]);

  const choferesOptions = useMemo(() => {
    const opts: SelectOption[] = [];
    let list = choferes;
    if (esChofer && currentUser?.id) {
      list = list.filter((ch: any) => Number(ch.id || ch.Id) === currentUser.id);
    }
    list.forEach((ch: any) => {
      opts.push({
        value: String(ch.id || ch.Id),
        label: `${ch.nombreCompleto || ch.nombre || ch.Nombre || `Chofer #${ch.id}`}`,
      });
    });
    return opts;
  }, [choferes, esChofer, currentUser]);

  const bancosOptions = useMemo(() => {
    const opts: SelectOption[] = [];
    bancos.forEach((b: any) => {
      opts.push({
        value: String(b.id || b.Id),
        label: `${b.nombre || b.Nombre}`,
      });
    });
    return opts;
  }, [bancos]);

  // Query del Reporte Activo
  const {
    data: datosReporte,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: [
      'reporte-oficial-1-1',
      tipoReporte,
      fechaInicio,
      fechaFin,
      finca1Id,
      finca2Id,
      companiaId,
      choferId,
      bancoId,
      tasaBcvActiva,
    ],
    queryFn: async () => {
      const idChoferEfectivo = esChofer && currentUser?.id ? currentUser.id : (choferId ? Number(choferId) : undefined);
      switch (tipoReporte) {
        case 'DIARIOS':
          return await sistemaApi.getReporteDiarios(fechaInicio, fechaFin, idChoferEfectivo);
        case 'RECEPTORIAS':
          return await sistemaApi.getReporteReceptorias(fechaInicio, fechaFin, companiaId ? Number(companiaId) : undefined);
        case 'FINCAS': {
          const ids = [finca1Id, finca2Id].filter(Boolean);
          const fIdsStr = ids.length > 0 ? ids.join(',') : undefined;
          return await sistemaApi.getReporteFincas(fechaInicio, fechaFin, fIdsStr);
        }
        case 'CHOFERES':
          return await sistemaApi.getReporteChoferes(fechaInicio, fechaFin, idChoferEfectivo);
        case 'BANCOS':
          return await sistemaApi.getReporteBancos(
            fechaInicio,
            fechaFin,
            bancoId ? Number(bancoId) : undefined,
            undefined,
            tasaBcvActiva
          );
        case 'RELACION_PAGOS_COMPANIAS':
          return await sistemaApi.getReporteRelacionCompanias(
            fechaInicio,
            fechaFin,
            companiaId ? Number(companiaId) : undefined,
            undefined,
            tasaBcvActiva
          );
        case 'RELACION_CHOFER': {
          const res = await sistemaApi.getReporteRelacionChoferes(fechaInicio, fechaFin);
          if (idChoferEfectivo) {
            return (res || []).filter((r: any) => String(r.usuarioId || r.UsuarioId) === String(idChoferEfectivo));
          }
          return res;
        }
        default:
          return [];
      }
    },
    staleTime: 1000 * 60 * 3,
    enabled:
      tipoReporte === 'DIARIOS' ||
      (tipoReporte === 'FINCAS' && Boolean(finca1Id || finca2Id)) ||
      (tipoReporte === 'RECEPTORIAS' && Boolean(companiaId)) ||
      (tipoReporte === 'CHOFERES' && Boolean(esChofer ? currentUser?.id : choferId)) ||
      tipoReporte === 'RELACION_CHOFER' ||
      (tipoReporte === 'BANCOS' && Boolean(bancoId)) ||
      tipoReporte === 'RELACION_PAGOS_COMPANIAS',
  });

  // Query de Historial de Precios para el modal de auditoría
  const { data: historialPrecios = [] } = useQuery({
    queryKey: ['historial-precios-reporte'],
    queryFn: () => catalogosApi.getHistorialPrecios(),
    enabled: modalHistorialPrecios,
  });

  // =========================================================================
  // CAPTURAS EN ALTA DEFINICIÓN (html2canvas) AL PORTAPAPELES O DESCARGA
  // =========================================================================
  const recortarEspacioBlancoInferior = (sourceCanvas: HTMLCanvasElement, paddingPx = 24): HTMLCanvasElement => {
    const ctx = sourceCanvas.getContext('2d');
    if (!ctx) return sourceCanvas;
    const { width, height } = sourceCanvas;
    const imgData = ctx.getImageData(0, 0, width, height).data;

    let bottomY = height - 1;
    // Buscar desde abajo hacia arriba la última fila que tenga contenido no blanco (ni casi blanco)
    for (let y = height - 1; y >= 0; y--) {
      let rowHasContent = false;
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x += 2) {
        const idx = rowOffset + x * 4;
        const r = imgData[idx];
        const g = imgData[idx + 1];
        const b = imgData[idx + 2];
        const a = imgData[idx + 3];
        if (a > 10 && (r < 248 || g < 248 || b < 248)) {
          rowHasContent = true;
          break;
        }
      }
      if (rowHasContent) {
        bottomY = y;
        break;
      }
    }

    const croppedHeight = Math.min(height, bottomY + 1 + paddingPx);
    if (croppedHeight >= height - 10) return sourceCanvas;

    const trimmed = document.createElement('canvas');
    trimmed.width = width;
    trimmed.height = croppedHeight;
    const tCtx = trimmed.getContext('2d');
    if (!tCtx) return sourceCanvas;
    tCtx.fillStyle = '#ffffff';
    tCtx.fillRect(0, 0, width, croppedHeight);
    tCtx.drawImage(sourceCanvas, 0, 0, width, croppedHeight, 0, 0, width, croppedHeight);
    return trimmed;
  };

  const ejecutarCaptura = async (elemento: HTMLElement | null, nombreArchivo: string) => {
    if (!elemento) return;
    try {
      toast.info('Generando captura en alta definición...');
      const rawCanvas = await html2canvas(elemento, {
        scale: 3,
        useCORS: true,
        backgroundColor: '#ffffff',
        ignoreElements: (el) => el.classList.contains('no-capture'),
        onclone: (clonedDoc, clonedEl) => {
          clonedDoc.querySelectorAll('.no-capture').forEach((n) => {
            (n as HTMLElement).style.display = 'none';
          });
          clonedEl.style.alignSelf = 'start';
          clonedEl.style.height = 'auto';
          clonedEl.style.minHeight = '0';
          clonedEl.style.marginBottom = '0';
          clonedEl.style.paddingBottom = '0';
          clonedEl.querySelectorAll('.report-card-demarcada').forEach((card) => {
            const c = card as HTMLElement;
            c.style.alignSelf = 'start';
            c.style.height = 'auto';
            c.style.minHeight = '0';
            c.style.marginBottom = '0';
            c.style.paddingBottom = '0';
          });
        },
      });

      const canvas = recortarEspacioBlancoInferior(rawCanvas, 24);

      canvas.toBlob(async (blob) => {
        if (!blob) return;
        try {
          if (navigator.clipboard && window.ClipboardItem) {
            const item = new ClipboardItem({ 'image/png': blob });
            await navigator.clipboard.write([item]);
            toast.success('¡Imagen copiada al portapapeles! Lista para pegar en WhatsApp (Ctrl+V)', {
              duration: 4000,
            });
            return;
          }
        } catch {
          // Fallback a descarga si el portapapeles está restringido
        }

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${nombreArchivo}.png`;
        a.click();
        URL.revokeObjectURL(url);
        toast.success(`Captura descargada como ${nombreArchivo}.png`);
      }, 'image/png');
    } catch (err: any) {
      console.error('Error al capturar:', err);
      toast.error('No se pudo generar la captura: ' + (err.message || ''));
    }
  };

  // =========================================================================
  // EXPORTACIÓN A EXCEL CON DISEÑO Y ESTILOS CORPORATIVOS
  // =========================================================================
  const descargarExcelConDiseno = (htmlTablas: string, nombreArchivo: string, tituloDocumento = 'Reporte') => {
    const excelDoc = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
      <head>
          <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
          <style>
              body { font-family: 'Segoe UI', Calibri, Arial, sans-serif; font-size: 10pt; color: #0f172a; margin: 15px; }
              table { border-collapse: collapse; width: 100%; margin-bottom: 22px; }
              .excel-banner-main { background-color: #1e1b4b !important; color: #ffffff !important; font-size: 14pt !important; font-weight: bold !important; text-align: center !important; padding: 12px !important; }
              .excel-banner-sub { background-color: #f1f5f9 !important; color: #1e293b !important; font-size: 10pt !important; font-weight: bold !important; padding: 8px 12px !important; border: 1px solid #cbd5e1 !important; }
              .excel-sec-header { background-color: #1e3a5f !important; color: #ffffff !important; font-size: 11pt !important; font-weight: bold !important; text-align: center !important; padding: 9px 12px !important; }
              .excel-th { background-color: #334155 !important; color: #ffffff !important; font-size: 10pt !important; font-weight: bold !important; text-align: center !important; padding: 8px 10px !important; border: 1px solid #475569 !important; }
              .excel-td { font-size: 10pt !important; padding: 6px 10px !important; border: 1px solid #cbd5e1 !important; text-align: center !important; }
              .excel-td-num { text-align: right !important; padding-right: 10px !important; font-weight: bold !important; }
              .excel-total-row td { background-color: #047857 !important; color: #ffffff !important; font-size: 10.5pt !important; font-weight: bold !important; text-align: center !important; padding: 9px 12px !important; }
          </style>
      </head>
      <body>
          ${htmlTablas}
      </body>
      </html>
    `;

    const blob = new Blob([excelDoc], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nombreArchivo.endsWith('.xls') ? nombreArchivo : `${nombreArchivo}.xls`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success('Reporte exportado a Excel con diseño y colores.');
  };

  const exportarReporteActualExcel = () => {
    if (!datosReporte) {
      toast.warning('No hay datos para exportar.');
      return;
    }
    const elem = contenedorRef.current;
    if (elem) {
      const clone = elem.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('.no-capture, button, input').forEach((e) => e.remove());
      descargarExcelConDiseno(clone.innerHTML, `Reporte_${tipoReporte}_${fechaInicio}_al_${fechaFin}`, `Reporte ${tipoReporte}`);
    }
  };

  // =========================================================================
  // MODALES AUXILIARES INTERACTIVOS (1:1 V2_3_11_26)
  // =========================================================================

  // Ajustar precio leche ácida en caliente
  const abrirModalAjustarPrecioAcida = async (fincaId: number, fincaNombre: string, precioActual = 0) => {
    const { value: precioInput } = await Swal.fire({
      title: 'Precio Leche Ácida / Mala',
      html: `
        <div style="text-align: left; background: #f8fafc; padding: 14px; border-radius: 8px; border: 1px solid #cbd5e1; margin-top: 10px;">
          <div style="font-size: 13px; font-weight: 700; color: #334155; margin-bottom: 4px;">Finca: <span style="color: #2563eb; font-weight: 800;">${fincaNombre}</span></div>
          <p style="font-size: 12px; color: #64748b; margin: 0 0 10px 0;">Ingrese el precio en USD por litro para la leche marcada como <strong>MALA / ÁCIDA</strong> (0 si no tiene valor):</p>
        </div>
      `,
      input: 'text',
      inputValue: precioActual > 0 ? String(precioActual) : '0',
      inputAttributes: { inputmode: 'decimal', placeholder: 'Ej: 0.65 (o 0)' },
      showCancelButton: true,
      confirmButtonText: '<i class="fa-solid fa-floppy-disk"></i> Guardar Precio Ácida',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#2563eb',
      cancelButtonColor: '#64748b',
      inputValidator: (val) => {
        const raw = (val ?? '').trim().replace(',', '.');
        const parsed = parseFloat(raw);
        if (raw === '' || isNaN(parsed) || parsed < 0) {
          return 'Por favor ingrese un precio válido mayor o igual a 0.';
        }
      },
    });

    if (precioInput !== undefined) {
      const parsedVal = parseFloat(String(precioInput).trim().replace(',', '.'));
      try {
        await catalogosApi.ajustarPrecioAcidaFinca({
          fincaId,
          precioLitroAcidaUSD: parsedVal,
        });
        toast.success(`Precio de leche ácida guardado ($${parsedVal.toFixed(2)}/L).`);
        refetch();
      } catch (err: any) {
        toast.error('No se pudo guardar el precio: ' + (err.message || ''));
      }
    }
  };

  // Ajuste de deducción/adelanto manual de finca
  const abrirModalAdelantoManualFinca = async (fincaId: number, fincaNombre: string, valorActual: number) => {
    const { value: nuevoAdelanto } = await Swal.fire({
      title: 'Adelanto / Deducción',
      html: `
        <div style="font-size: 14px; color: #cbd5e1; margin-bottom: 12px;">
          Finca: <strong style="color: #38bdf8;">${fincaNombre}</strong>
        </div>
        <label style="font-size: 12px; color: #94a3b8; display: block; margin-bottom: 6px; text-align: left;">
          Monto del Adelanto en USD ($):
        </label>
      `,
      input: 'number',
      inputValue: valorActual || 0,
      inputAttributes: { min: '0', step: '0.01' },
      showCancelButton: true,
      confirmButtonText: 'Aplicar al Reporte',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#d97706',
      cancelButtonColor: '#64748b',
      background: '#1e293b',
      color: '#fff',
    });

    if (nuevoAdelanto !== undefined && nuevoAdelanto !== null) {
      const val = parseFloat(nuevoAdelanto) || 0;
      setAdelantosManuales((prev) => ({ ...prev, [fincaId]: val }));
      setMostrarAdelanto(true);
      toast.success(`Adelanto manual de $${val.toFixed(2)} aplicado a ${fincaNombre}.`);
    }
  };

  // Actualizar tarifas de compañía (Vaca, Búfala, Ácida) en caliente
  const abrirModalActualizarPrecioCompania = async (comp: any) => {
    if (!canEditReportes) {
      toast.error('No tienes permiso para modificar tarifas desde reportes.');
      return;
    }
    const compId = comp.companiaId || comp.CompaniaId || comp.id;
    const compNombre = comp.companiaNombre || comp.CompaniaNombre || comp.nombre;
    const esTransp = String(comp.tipoServicio || '').toUpperCase().includes('TRANSP');

    const pVaca = Number(comp.precioLitroUSD || comp.PrecioLitroUSD || 0);
    const pBufala = Number(comp.precioBufalaLitroUSD || comp.PrecioBufalaLitroUSD || pVaca);
    const pAcida = Number(comp.precioAcidaLitroUSD || comp.PrecioAcidaLitroUSD || 0);

    const { value: formValues } = await Swal.fire({
      title: `
        <div style="font-size: 17px; font-weight: 800; color: #0f172a; display: flex; align-items: center; justify-content: center; gap: 8px;">
          <i class="fa-solid ${esTransp ? 'fa-truck-ramp-box' : 'fa-tags'}" style="color: ${esTransp ? '#7e22ce' : '#2563eb'};"></i>
          ${esTransp ? 'Actualizar Tarifas de Flete' : 'Actualizar Precios de Leche'}
        </div>
      `,
      html: `
        <div style="text-align: left; margin-top: 10px;">
          <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; margin-bottom: 14px;">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <span style="font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase;">Compañía / Planta</span>
              <span style="font-size: 10.5px; font-weight: 800; padding: 2px 7px; border-radius: 5px; background: ${esTransp ? '#f3e8ff; color: #7e22ce;' : '#e0f2fe; color: #0284c7;'}">
                ${esTransp ? 'TRANSPORTE' : 'RUTA PROPIA'}
              </span>
            </div>
            <div style="font-size: 15px; font-weight: 800; color: #0f172a; margin-top: 2px;">${compNombre}</div>
          </div>

          <div style="display: grid; grid-template-columns: ${hasBufala ? '1fr 1fr 1fr' : '1fr 1fr'}; gap: 10px; margin-bottom: 14px;">
            <div>
              <label style="display: flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 700; color: #1e293b; margin-bottom: 5px;">
                <span style="width: 8px; height: 8px; border-radius: 50%; background: #16a34a;"></span>
                ${esTransp ? 'Flete Vaca' : 'Precio Vaca'}:
              </label>
              <input id="swalNuevoPrecioVaca" type="text" inputmode="decimal" value="${pVaca.toFixed(4)}"
                style="width: 100%; box-sizing: border-box; padding: 8px 6px; font-size: 15px; font-weight: 800; color: #047857; text-align: center; border: 1.5px solid #86efac; border-radius: 8px; outline: none; background: #f0fdf4;" />
            </div>
            ${hasBufala ? `
            <div>
              <label style="display: flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 700; color: #1e293b; margin-bottom: 5px;">
                <span style="width: 8px; height: 8px; border-radius: 50%; background: #7e22ce;"></span>
                ${esTransp ? 'Flete Búfala' : 'Precio Búfala'}:
              </label>
              <input id="swalNuevoPrecioBufala" type="text" inputmode="decimal" value="${pBufala.toFixed(4)}"
                style="width: 100%; box-sizing: border-box; padding: 8px 6px; font-size: 15px; font-weight: 800; color: #7e22ce; text-align: center; border: 1.5px solid #d8b4fe; border-radius: 8px; outline: none; background: #faf5ff;" />
            </div>` : ''}
            <div>
              <label style="display: flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 700; color: #1e293b; margin-bottom: 5px;">
                <span style="width: 8px; height: 8px; border-radius: 50%; background: #e11d48;"></span>
                ${esTransp ? 'Flete Ácida' : 'Ácida / Mala'}:
              </label>
              <input id="swalNuevoPrecioAcida" type="text" inputmode="decimal" value="${pAcida.toFixed(4)}"
                style="width: 100%; box-sizing: border-box; padding: 8px 6px; font-size: 15px; font-weight: 800; color: #e11d48; text-align: center; border: 1.5px solid #fecdd3; border-radius: 8px; outline: none; background: #fff1f2;" />
            </div>
          </div>

          <div style="margin-bottom: 8px;">
            <label style="display: block; font-size: 11.5px; font-weight: 700; color: #64748b; margin-bottom: 4px;">
              <i class="fa-solid fa-comment-dots"></i> Motivo / Observación (Opcional):
            </label>
            <input id="swalObsPrecioCompania" type="text" placeholder="Ej. Ajuste semanal de tarifa pactada"
              style="width: 100%; box-sizing: border-box; padding: 8px 10px; font-size: 12.5px; border: 1px solid #cbd5e1; border-radius: 8px; outline: none;" />
          </div>
        </div>
      `,
      width: 520,
      showCancelButton: true,
      confirmButtonText: '<i class="fa-solid fa-floppy-disk"></i> Guardar Precios',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#2563eb',
      cancelButtonColor: '#64748b',
      preConfirm: () => {
        const rawV = (document.getElementById('swalNuevoPrecioVaca') as HTMLInputElement)?.value.replace(',', '.');
        const rawB = (document.getElementById('swalNuevoPrecioBufala') as HTMLInputElement)?.value.replace(',', '.');
        const rawA = (document.getElementById('swalNuevoPrecioAcida') as HTMLInputElement)?.value.replace(',', '.');
        const obs = (document.getElementById('swalObsPrecioCompania') as HTMLInputElement)?.value || '';

        const v = parseFloat(rawV);
        const b = parseFloat(rawB);
        const a = parseFloat(rawA) || 0;

        if (isNaN(v) || v < 0) {
          Swal.showValidationMessage('Ingresa una tarifa válida para vaca.');
          return false;
        }
        return { nuevoPrecioUSD: v, nuevoPrecioBufalaUSD: isNaN(b) ? v : b, nuevoPrecioAcidaUSD: a, observacion: obs };
      },
    });

    if (formValues) {
      try {
        await catalogosApi.actualizarPrecioCompania(compId, formValues);
        toast.success(`Tarifas de ${compNombre} actualizadas exitosamente.`);
        refetch();
      } catch (err: any) {
        toast.error('Error al actualizar precios: ' + (err.message || ''));
      }
    }
  };

  // Checkbox de pago bancario
  const togglePagoFinca = async (fincaId: number, isChecked: boolean, fInfo: any) => {
    if (!canEditReportes) {
      toast.error('No tienes permiso para registrar pagos bancarios.');
      return;
    }
    setPagosMarcados((prev) => ({ ...prev, [fincaId]: isChecked }));
    if (isChecked) {
      try {
        await finanzasApi.pagarPreliquidacion({
          fincaId,
          cicloId: fInfo.cicloId || cicloActivo?.id || 0,
          referenciaPago: `PAGO-REP-${Date.now().toString().slice(-6)}`,
          montoUSD: Number(fInfo.totalUSD || 0),
          montoBs: Number(fInfo.totalNetoBs || fInfo.totalBs || 0),
          tasaBCV: tasaBcvActiva,
        });
        toast.success(`Pago registrado para ${fInfo.fincaNombre || 'finca'}.`);
      } catch (err: any) {
        setPagosMarcados((prev) => ({ ...prev, [fincaId]: false }));
        toast.error(err?.response?.data?.message || 'Error al registrar el pago bancario.');
      }
    }
  };

  return (
    <section id="tab-reportes" className="tab-content active" style={{ display: 'block', paddingBottom: '40px' }}>
      {/* ENCABEZADO COMPACTO LIMPIO */}
      <div
        className="view-header mb-4"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          marginBottom: '16px',
        }}
      >
        <div>
          <h2
            className="view-title"
            style={{
              margin: 0,
              fontSize: '19px',
              fontWeight: 900,
              color: '#0f172a',
              letterSpacing: '-0.3px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <i className="fa-solid fa-chart-pie" style={{ color: '#2563eb' }}></i>
            Reportes e Información General
          </h2>
          <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 500 }}>
            Balances, nómina bancaria, relación de compañías y resumen de recolección.
          </span>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => window.print()}
            style={{
              borderRadius: '8px',
              padding: '7px 14px',
              fontSize: '12.5px',
              fontWeight: 700,
              background: '#ffffff',
              borderColor: '#cbd5e1',
              color: '#334155',
            }}
          >
            <i className="fa-solid fa-print"></i> Imprimir / PDF
          </button>
          <button
            type="button"
            className="btn btn-sm btn-success"
            onClick={exportarReporteActualExcel}
            style={{
              borderRadius: '8px',
              padding: '7px 16px',
              fontSize: '12.5px',
              fontWeight: 700,
              background: '#059669',
              color: '#ffffff',
              border: 'none',
            }}
          >
            <i className="fa-solid fa-file-excel"></i> Exportar Excel
          </button>
        </div>
      </div>

      {/* PANEL DE FILTROS REORDENADO: 1. TIPO DE REPORTE · 2. PERÍODO Y FECHAS · 3. FILTROS ESPECÍFICOS */}
      {(() => {
        const repOperacion = catalogosDisponibles.filter((r) => r.grupo === 'OPERACION');
        const repFinanzas = catalogosDisponibles.filter((r) => r.grupo === 'FINANZAS');
        const reporteActivoMeta = catalogosDisponibles.find((r) => r.value === tipoReporte);
        const tieneSubFiltros = tipoReporte !== 'DIARIOS';

        return (
          <div className="tzl-rep-panel">
            {/* NIVEL 1: SELECTOR DE TIPO DE REPORTE EN 1 CLIC (OPERACIÓN vs FINANZAS) */}
            <div className="tzl-rep-section">
              <div className="tzl-rep-section-head">
                <span className="tzl-rep-section-title">
                  <i className="fa-solid fa-layer-group" style={{ color: '#2563eb' }}></i>
                  1. Tipo de Reporte
                </span>
                {reporteActivoMeta && (
                  <span style={{ fontSize: '11.5px', color: 'var(--rep-muted)', fontWeight: 600 }}>
                    {reporteActivoMeta.desc}
                  </span>
                )}
              </div>

              <div className="tzl-rep-type-groups" role="tablist" aria-label="Tipo de reporte">
                <div className="tzl-rep-type-group">
                  <span className="tzl-rep-group-tag">Operación</span>
                  {repOperacion.map((rep) => (
                    <button
                      key={rep.value}
                      type="button"
                      role="tab"
                      aria-selected={tipoReporte === rep.value}
                      className={`tzl-rep-type-btn ${tipoReporte === rep.value ? 'is-active' : ''}`}
                      onClick={() => setTipoReporte(rep.value)}
                    >
                      <i className={`fa-solid ${rep.icon}`}></i>
                      <span>{rep.shortLabel}</span>
                    </button>
                  ))}
                </div>

                {repFinanzas.length > 0 && (
                  <>
                    <div className="tzl-rep-group-divider" aria-hidden="true" />
                    <div className="tzl-rep-type-group">
                      <span className="tzl-rep-group-tag">Pagos</span>
                      {repFinanzas.map((rep) => (
                        <button
                          key={rep.value}
                          type="button"
                          role="tab"
                          aria-selected={tipoReporte === rep.value}
                          className={`tzl-rep-type-btn is-finance ${tipoReporte === rep.value ? 'is-active' : ''}`}
                          onClick={() => setTipoReporte(rep.value)}
                        >
                          <i className={`fa-solid ${rep.icon}`}></i>
                          <span>{rep.shortLabel}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* NIVEL 2: PERÍODO Y RANGO DE FECHAS + ATAJOS RÁPIDOS */}
            <div className="tzl-rep-section">
              <div className="tzl-rep-section-head">
                <span className="tzl-rep-section-title">
                  <i className="fa-regular fa-calendar-days" style={{ color: '#0284c7' }}></i>
                  2. Período y Fechas
                </span>
                <div className="tzl-rep-presets">
                  {[
                    { id: 'SEMANA_ACTIVA', label: 'Semana Activa', icon: 'fa-star' },
                    { id: 'HOY', label: 'Hoy', icon: 'fa-clock' },
                    { id: 'ULT7', label: 'Últimos 7 días', icon: 'fa-calendar-week' },
                    { id: 'MES_ACTUAL', label: 'Este Mes', icon: 'fa-calendar' },
                    { id: 'MES_PASADO', label: 'Mes Pasado', icon: 'fa-backward-step' },
                    { id: 'ANIO_ACTUAL', label: 'Todo el Año', icon: 'fa-calendar-check' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`tzl-rep-preset-btn ${presetPeriodo === p.id ? 'is-active' : ''}`}
                      onClick={() => aplicarPresetPeriodo(p.id as any)}
                    >
                      <i className={`fa-solid ${p.icon}`} style={{ fontSize: '10px' }}></i>
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tzl-rep-date-grid">
                <div>
                  <label className="tzl-rep-label">
                    <i className="fa-regular fa-calendar-check" style={{ color: '#2563eb' }}></i>
                    Semana Operativa
                  </label>
                  <SearchableSelect
                    options={[
                      { value: '', label: 'Rango Manual / Personalizado' },
                      ...ciclosLista.map((c: any) => ({
                        value: String(c.id ?? c.Id),
                        label: `${c.codigo || c.Codigo || `Semana #${c.numeroSemana || c.id}`}${String(c.estado || c.Estado || '').toUpperCase() === 'ABIERTO' ? ' ★' : ''}`,
                      })),
                    ]}
                    value={cicloSeleccionadoId}
                    onChange={(val) => handleSeleccionarSemanaReporte(String(val ?? ''))}
                    placeholder="Seleccionar semana..."
                    style={{ minHeight: '40px' }}
                  />
                </div>
                <div>
                  <label className="tzl-rep-label">Desde</label>
                  <input
                    type="date"
                    className="form-input"
                    value={fechaInicio}
                    onChange={(e) => {
                      fechasEditadasManualRef.current = true;
                      setCicloSeleccionadoId('');
                      setPresetPeriodo('MANUAL');
                      setFechaInicio(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        refetch();
                      }
                    }}
                    style={{ height: '40px', fontSize: '13px', fontWeight: 700, width: '100%', borderRadius: '9px' }}
                  />
                </div>
                <div>
                  <label className="tzl-rep-label">Hasta</label>
                  <input
                    type="date"
                    className="form-input"
                    value={fechaFin}
                    onChange={(e) => {
                      fechasEditadasManualRef.current = true;
                      setCicloSeleccionadoId('');
                      setPresetPeriodo('MANUAL');
                      setFechaFin(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        refetch();
                      }
                    }}
                    style={{ height: '40px', fontSize: '13px', fontWeight: 700, width: '100%', borderRadius: '9px' }}
                  />
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => refetch()}
                    style={{
                      height: '40px',
                      padding: '0 18px',
                      fontWeight: 800,
                      fontSize: '13px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '7px',
                      borderRadius: '9px',
                    }}
                  >
                    <i className="fa-solid fa-magnifying-glass"></i> Consultar
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={limpiarFiltrosReportes}
                    title="Volver a la semana activa y limpiar filtros"
                    style={{
                      height: '40px',
                      padding: '0 13px',
                      fontWeight: 700,
                      fontSize: '12.5px',
                      borderRadius: '9px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <i className="fa-solid fa-rotate-left"></i> Limpiar
                  </button>
                </div>
              </div>
            </div>

            {/* NIVEL 3: FILTROS ESPECÍFICOS DEL REPORTE SELECCIONADO (SOLO SI APLICA) */}
            {tieneSubFiltros && (
              <div className="tzl-rep-section is-alt">
                <div className="tzl-rep-section-head">
                  <span className="tzl-rep-section-title">
                    <i className="fa-solid fa-filter" style={{ color: '#10b981' }}></i>
                    3. Filtros de {reporteActivoMeta?.shortLabel || 'Reporte'}
                  </span>
                </div>

                {/* Subfiltro FINCAS: Finca 1 y Finca 2 */}
                {tipoReporte === 'FINCAS' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px' }}>
                    <div>
                      <label className="tzl-rep-label">
                        <i className="fa-solid fa-cow" style={{ color: '#2563eb' }}></i>
                        Finca Principal (buscar por nombre o dueño)
                      </label>
                      <SearchableSelect
                        options={fincasOptions}
                        value={finca1Id}
                        onChange={(val) => setFinca1Id(String(val || ''))}
                        placeholder="Seleccionar Finca Principal..."
                        searchPlaceholder="Buscar finca por nombre o productor..."
                      />
                    </div>
                    <div>
                      <label className="tzl-rep-label">
                        <i className="fa-solid fa-code-compare" style={{ color: '#10b981' }}></i>
                        Comparar con 2da Finca (Opcional)
                      </label>
                      <SearchableSelect
                        options={fincasOptions}
                        value={finca2Id}
                        onChange={(val) => setFinca2Id(String(val || ''))}
                        placeholder="Seleccionar 2da Finca (Opcional)..."
                        searchPlaceholder="Buscar finca por nombre o productor..."
                      />
                    </div>
                  </div>
                )}

                {/* Subfiltro RECEPTORIAS: Receptoría / Planta */}
                {tipoReporte === 'RECEPTORIAS' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 440px)', gap: '16px' }}>
                    <div>
                      <label className="tzl-rep-label">
                        <i className="fa-solid fa-warehouse" style={{ color: '#10b981' }}></i>
                        Receptoría / Planta
                      </label>
                      <SearchableSelect
                        options={companiasOptions}
                        value={companiaId}
                        onChange={(val) => setCompaniaId(String(val || ''))}
                        placeholder="Seleccionar Receptoría / Planta..."
                        searchPlaceholder="Buscar receptoría..."
                      />
                    </div>
                  </div>
                )}

                {/* Subfiltro CHOFERES: Conductor */}
                {tipoReporte === 'CHOFERES' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 440px)', gap: '16px' }}>
                    <div>
                      <label className="tzl-rep-label">
                        <i className="fa-solid fa-id-badge" style={{ color: '#0284c7' }}></i>
                        Conductor / Chofer
                      </label>
                      <SearchableSelect
                        options={choferesOptions}
                        value={choferId}
                        onChange={(val) => setChoferId(String(val || ''))}
                        placeholder="Seleccionar conductor..."
                        searchPlaceholder="Buscar conductor..."
                      />
                    </div>
                  </div>
                )}

                {/* Subfiltro RELACION CHOFER: Conductor (opcional Todos o 1) */}
                {tipoReporte === 'RELACION_CHOFER' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 480px)', gap: '16px' }}>
                    <div>
                      <label className="tzl-rep-label">
                        <i className="fa-solid fa-truck-arrow-right" style={{ color: '#ea580c' }}></i>
                        Conductor / Chofer (dejar en Todos para comparativo general)
                      </label>
                      <SearchableSelect
                        options={esChofer ? choferesOptions : [{ value: '', label: '— Todos los Choferes (Comparativo de Mermas) —' }, ...choferesOptions]}
                        value={choferId}
                        onChange={(val) => setChoferId(String(val || ''))}
                        placeholder="Todos los Choferes..."
                        searchPlaceholder="Buscar chofer..."
                      />
                    </div>
                  </div>
                )}

                {/* Subfiltro BANCOS: Banco y Tasa BCV */}
                {tipoReporte === 'BANCOS' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', alignItems: 'flex-end' }}>
                    <div>
                      <label className="tzl-rep-label">
                        <i className="fa-solid fa-building-columns" style={{ color: '#d97706' }}></i>
                        Entidad Bancaria
                      </label>
                      <SearchableSelect
                        options={bancosOptions}
                        value={bancoId}
                        onChange={(val) => setBancoId(String(val || ''))}
                        placeholder="Seleccionar Banco..."
                        searchPlaceholder="Buscar banco..."
                      />
                    </div>
                    <div>
                      <label className="tzl-rep-label">
                        <i className="fa-solid fa-coins" style={{ color: '#059669' }}></i>
                        Tasa BCV (Bs/$) — Opcional
                      </label>
                      <input
                        type="number"
                        step="0.0001"
                        className="form-input"
                        placeholder={`Tasa actual: ${formatearNumero(bcvHoy?.tasaDolarBs || bcvHoy?.tasa || 0, 2)}`}
                        value={tasaManual}
                        onChange={(e) => setTasaManual(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            refetch();
                          }
                        }}
                        style={{ height: '40px', fontSize: '13.5px', fontWeight: 700, width: '100%', borderRadius: '9px' }}
                      />
                    </div>
                  </div>
                )}

                {/* Subfiltro RELACION DE PAGOS COMPAÑIAS: Compañía y Tasa BCV */}
                {tipoReporte === 'RELACION_PAGOS_COMPANIAS' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', alignItems: 'flex-end' }}>
                    <div>
                      <label className="tzl-rep-label">
                        <i className="fa-solid fa-building-wheat" style={{ color: '#9333ea' }}></i>
                        Compañía / Planta
                      </label>
                      <SearchableSelect
                        options={companiasOptions}
                        value={companiaId}
                        onChange={(val) => setCompaniaId(String(val || ''))}
                        placeholder="Todas las Compañías (o buscar una)..."
                        searchPlaceholder="Buscar compañía..."
                        allowClear
                      />
                    </div>
                    <div>
                      <label className="tzl-rep-label">
                        <i className="fa-solid fa-coins" style={{ color: '#059669' }}></i>
                        Tasa BCV (Bs/$) — Opcional
                      </label>
                      <input
                        type="number"
                        step="0.0001"
                        className="form-input"
                        placeholder={`Tasa actual: ${formatearNumero(bcvHoy?.tasaDolarBs || bcvHoy?.tasa || 0, 2)}`}
                        value={tasaManual}
                        onChange={(e) => setTasaManual(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            refetch();
                          }
                        }}
                        style={{ height: '40px', fontSize: '13.5px', fontWeight: 700, width: '100%', borderRadius: '9px' }}
                      />
                    </div>
                  </div>
                )}

                {/* ACCIONES EXCLUSIVAS DE REPORTES FINCAS (COMPARATIVA) */}
                {tipoReporte === 'FINCAS' && finca1Id && finca2Id && (
                  <div style={{ marginTop: '12px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => setMostrarConsolidadoManual(!mostrarConsolidadoManual)}
                      className="btn btn-outline"
                      style={{ fontWeight: 700, fontSize: '12px', padding: '6px 12px', borderRadius: '8px' }}
                    >
                      <i className={`fa-solid ${mostrarConsolidadoManual ? 'fa-eye-slash' : 'fa-calculator'}`}></i>
                      {mostrarConsolidadoManual ? 'Ocultar Suma' : 'Sumar Totales (Opcional)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="btn btn-outline"
                      style={{ fontWeight: 700, fontSize: '12px', padding: '6px 12px', borderRadius: '8px' }}
                    >
                      <i className="fa-solid fa-print"></i> Imprimir Ambas Tablas
                    </button>
                    <button
                      type="button"
                      onClick={() => ejecutarCaptura(contenedorRef.current, `Consolidado_Fincas_${fechaInicio}_al_${fechaFin}`)}
                      className="btn"
                      style={{
                        background: 'linear-gradient(135deg, #0284c7, #2563eb)',
                        color: '#ffffff',
                        border: 'none',
                        fontWeight: 700,
                        fontSize: '12px',
                        padding: '6px 14px',
                        borderRadius: '8px',
                        boxShadow: '0 2px 6px rgba(37,99,235,0.3)',
                      }}
                    >
                      <i className="fa-solid fa-camera"></i> Capturar Imagen Ambas
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* =======================================================================
          CONTENEDOR DE RESULTADOS SEGÚN EL REPORTE (1:1 V2_3_11_26)
         ======================================================================= */}
      <div ref={contenedorRef} id="contenedorResultadoReporte">
        {isLoading ? (
          <div style={{ textAlign: 'center', padding: '50px', background: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
            <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: '32px', color: '#2563eb', marginBottom: '12px', display: 'block' }}></i>
            <div style={{ fontWeight: 700, color: '#0f172a' }}>Cargando datos del reporte oficial...</div>
          </div>
        ) : tipoReporte === 'FINCAS' && !finca1Id && !finca2Id ? (
          <div style={{ textAlign: 'center', padding: '48px 20px', background: '#ffffff', borderRadius: '12px', border: '1px dashed #cbd5e1', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
            <i className="fa-solid fa-cow" style={{ fontSize: '40px', marginBottom: '12px', color: '#4f46e5', display: 'block' }}></i>
            <h3 style={{ fontSize: '16px', color: '#0f172a', fontWeight: 700, marginBottom: '6px' }}>Escriba y Seleccione una Finca</h3>
            <p style={{ color: '#64748b', fontSize: '13px', margin: 0 }}>
              Seleccione en el campo <strong>Finca Principal</strong> (y opcionalmente <strong>Comparar / 2da Finca</strong>) para consultar su reporte.
            </p>
          </div>
        ) : tipoReporte === 'RECEPTORIAS' && !companiaId ? (
          <div style={{ textAlign: 'center', padding: '48px 20px', background: '#ffffff', borderRadius: '12px', border: '1px dashed #cbd5e1', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
            <i className="fa-solid fa-truck" style={{ fontSize: '40px', marginBottom: '12px', color: '#059669', display: 'block' }}></i>
            <h3 style={{ fontSize: '16px', color: '#0f172a', fontWeight: 700, marginBottom: '6px' }}>Seleccione una Receptoría / Planta</h3>
            <p style={{ color: '#64748b', fontSize: '13px', margin: 0 }}>
              Seleccione en el campo <strong>Receptoría o Planta</strong> para buscar y consultar sus entregas.
            </p>
          </div>
        ) : tipoReporte === 'CHOFERES' && !choferId ? (
          <div style={{ textAlign: 'center', padding: '48px 20px', background: '#ffffff', borderRadius: '12px', border: '1px dashed #cbd5e1', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
            <i className="fa-solid fa-user-tie" style={{ fontSize: '40px', marginBottom: '12px', color: '#0284c7', display: 'block' }}></i>
            <h3 style={{ fontSize: '16px', color: '#0f172a', fontWeight: 700, marginBottom: '6px' }}>Seleccione un Conductor / Chofer</h3>
            <p style={{ color: '#64748b', fontSize: '13px', margin: 0 }}>
              Seleccione un chofer para visualizar el reporte detallado de recolecciones.
            </p>
          </div>
        ) : tipoReporte === 'BANCOS' && !bancoId ? (
          <div style={{ textAlign: 'center', padding: '48px 20px', background: '#ffffff', borderRadius: '12px', border: '1px dashed #cbd5e1', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
            <i className="fa-solid fa-building-columns" style={{ fontSize: '40px', marginBottom: '12px', color: '#d97706', display: 'block' }}></i>
            <h3 style={{ fontSize: '16px', color: '#0f172a', fontWeight: 700, marginBottom: '6px' }}>Seleccione un Banco</h3>
            <p style={{ color: '#64748b', fontSize: '13px', margin: 0 }}>
              Seleccione una entidad bancaria para generar la nómina de transferencias y pagos.
            </p>
          </div>
        ) : (
          <>
            {/* 1. REPORTE DIARIOS */}
            {tipoReporte === 'DIARIOS' && (
              <RenderReporteDiarios
                data={datosReporte}
                fechaDesde={fechaInicio}
                fechaHasta={fechaFin}
                onCapturar={ejecutarCaptura}
                onExportarExcel={descargarExcelConDiseno}
              />
            )}

            {/* 2. REPORTE RECEPTORIAS */}
            {tipoReporte === 'RECEPTORIAS' && (
              <RenderReporteReceptorias
                data={datosReporte}
                fechaDesde={fechaInicio}
                fechaHasta={fechaFin}
                tasaBcv={tasaBcvActiva}
                onCapturar={ejecutarCaptura}
                onExportarExcel={descargarExcelConDiseno}
              />
            )}

            {/* 3. REPORTE FINCAS */}
            {tipoReporte === 'FINCAS' && (
              <RenderReporteFincas
                data={datosReporte}
                fechaDesde={fechaInicio}
                fechaHasta={fechaFin}
                tasaBcv={tasaBcvActiva}
                mostrarAdelanto={mostrarAdelanto}
                adelantosManuales={adelantosManuales}
                mostrarConsolidadoManual={mostrarConsolidadoManual}
                  onToggleAdelanto={() => setMostrarAdelanto(!mostrarAdelanto)}
                  onToggleConsolidado={() => setMostrarConsolidadoManual(!mostrarConsolidadoManual)}
                onCapturar={ejecutarCaptura}
                onExportarExcel={descargarExcelConDiseno}
                onAjustarPrecioAcida={abrirModalAjustarPrecioAcida}
                onAjustarAdelantoManual={abrirModalAdelantoManualFinca}
              />
            )}

            {/* 4. REPORTE CHOFERES */}
            {tipoReporte === 'CHOFERES' && (
              <RenderReporteChoferes
                data={datosReporte}
                fechaDesde={fechaInicio}
                fechaHasta={fechaFin}
                onCapturar={ejecutarCaptura}
                onExportarExcel={descargarExcelConDiseno}
              />
            )}

            {/* 5. REPORTE BANCOS */}
            {tipoReporte === 'BANCOS' && (
              <RenderReporteBancos
                data={datosReporte}
                fechaDesde={fechaInicio}
                fechaHasta={fechaFin}
                tasaBcv={tasaBcvActiva}
                pagosMarcados={pagosMarcados}
                onTogglePago={togglePagoFinca}
                onVerRecibo={(rec) => setReciboModal(rec)}
                onCapturar={ejecutarCaptura}
                onExportarExcel={descargarExcelConDiseno}
              />
            )}

            {/* 6. RELACIÓN DE PAGOS DE COMPAÑÍAS */}
            {tipoReporte === 'RELACION_PAGOS_COMPANIAS' && (
              <RenderReporteRelacionCompanias
                data={datosReporte}
                fechaDesde={fechaInicio}
                fechaHasta={fechaFin}
                tasaBcv={tasaBcvActiva}
                filtroServicio={filtroServicioCompania}
                onCambiarFiltroServicio={setFiltroServicioCompania}
                onAbrirHistorialPrecios={() => setModalHistorialPrecios(true)}
                onAjustarPrecios={abrirModalActualizarPrecioCompania}
                onVerDetalleEntregas={(comp) => setModalEntregasCompania(comp)}
                onCapturar={ejecutarCaptura}
                onExportarExcel={descargarExcelConDiseno}
              />
            )}

            {/* 7. RELACIÓN CHOFER */}
            {tipoReporte === 'RELACION_CHOFER' && (
              <RenderReporteRelacionChoferes
                data={datosReporte}
                fechaDesde={fechaInicio}
                fechaHasta={fechaFin}
                filtroTermino={filtroEnVivoChoferes}
                onCambiarFiltroTermino={setFiltroEnVivoChoferes}
                onCapturar={ejecutarCaptura}
                onExportarExcel={descargarExcelConDiseno}
              />
            )}
          </>
        )}
      </div>

      {/* MODAL DETALLE DE ENTREGAS COMPAÑÍA (900px 1:1 V2_3_11_26) */}
      {modalEntregasCompania && (
        <ModalDetalleEntregasCompania
          compania={modalEntregasCompania}
          onClose={() => setModalEntregasCompania(null)}
        />
      )}

      {/* MODAL HISTORIAL DE LOG DE PRECIOS */}
      {modalHistorialPrecios && (
        <ModalHistorialPrecios
          historial={historialPrecios}
          onClose={() => setModalHistorialPrecios(false)}
        />
      )}

      {/* MODAL RECIBO DE PAGO LIQUIDACIÓN */}
      {reciboModal && (
        <ModalReciboLiquidacion
          datos={reciboModal}
          tasaBcv={tasaBcvActiva}
          onClose={() => setReciboModal(null)}
          onCapturar={ejecutarCaptura}
        />
      )}
    </section>
  );
};

// =========================================================================
// SUBCOMPONENTES RENDER POR CADA REPORTE (1:1 V2_3_11_26)
// =========================================================================

// --- 1. RENDER REPORTE DIARIOS ---
const RenderReporteDiarios: React.FC<{
  data: any;
  fechaDesde: string;
  fechaHasta: string;
  onCapturar: (el: HTMLElement | null, titulo: string) => void;
  onExportarExcel: (html: string, nombre: string) => void;
}> = ({ data, fechaDesde, fechaHasta, onCapturar, onExportarExcel }) => {
  const tablas = [
    { titulo: 'DIARIO RUTAS', items: data?.diarioRutas || [], total: data?.totalDiarioRutas || 0 },
    { titulo: 'DIARIO RECEPTORIAS', items: data?.diarioReceptorias || [], total: data?.totalDiarioReceptorias || 0 },
    { titulo: 'DIARIO TRANSPORTE RUTAS', items: data?.diarioTransporteRutas || [], total: data?.totalDiarioTransporteRutas || 0 },
    { titulo: 'DIARIO TRANSPORTE RECEPTORIAS', items: data?.diarioTransporteReceptorias || [], total: data?.totalDiarioTransporteReceptorias || 0 },
  ];

  return (
    <div className="report-grid-cards" style={{ alignItems: 'start' }}>
      {tablas.map((t, idx) => {
        const cardRef = React.createRef<HTMLDivElement>();
        return (
          <div key={idx} ref={cardRef} className="report-card-demarcada">
            <table className="table-reporte-demarcada">
              <thead>
                <tr>
                  <th colSpan={2}>{t.titulo}</th>
                </tr>
                <tr>
                  <th style={{ width: '50%' }}>FECHA</th>
                  <th style={{ width: '50%' }}>LITROS</th>
                </tr>
              </thead>
              <tbody>
                {t.items.length === 0 ? (
                  <tr>
                    <td colSpan={2} style={{ color: '#94a3b8', fontStyle: 'italic', padding: '16px' }}>
                      Sin registros en este período
                    </td>
                  </tr>
                ) : (
                  t.items.map((it: any, iIdx: number) => (
                    <tr key={iIdx}>
                      <td>{formatearFechaLocal(it.fecha)}</td>
                      <td style={{ fontWeight: 800 }}>{formatearNumero(it.litros)}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td>TOTAL</td>
                  <td>{formatearNumero(t.total)}</td>
                </tr>
              </tfoot>
            </table>

            <div className="no-capture" style={{ marginTop: '14px', display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="btn-exportar-card"
                onClick={() => {
                  if (cardRef.current) {
                    onExportarExcel(cardRef.current.innerHTML, `${t.titulo.replace(/\s+/g, '_')}_${fechaDesde}_al_${fechaHasta}`);
                  }
                }}
              >
                <i className="fa-solid fa-file-excel"></i> Exportar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onCapturar(cardRef.current, `${t.titulo.replace(/\s+/g, '_')}_${fechaDesde}`)}
                style={{
                  background: 'linear-gradient(135deg, #0284c7, #2563eb)',
                  border: 'none',
                  color: '#ffffff',
                  fontWeight: 700,
                  padding: '6px 14px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className="fa-solid fa-camera"></i> Capturar Imagen
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

// --- 2. RENDER REPORTE RECEPTORIAS ---
const RenderReporteReceptorias: React.FC<{
  data: any[];
  fechaDesde: string;
  fechaHasta: string;
  tasaBcv: number;
  onCapturar: (el: HTMLElement | null, titulo: string) => void;
  onExportarExcel: (html: string, nombre: string) => void;
}> = ({ data, fechaDesde, fechaHasta, tasaBcv, onCapturar, onExportarExcel }) => {
  const lista = Array.isArray(data) ? data : [];

  if (lista.length === 0) {
    return (
      <div style={{ textAlign: 'center', padding: '40px', background: '#ffffff', borderRadius: '12px', border: '1px dashed #cbd5e1', color: '#64748b' }}>
        No se encontraron descargas o entregas en receptorías para el rango seleccionado.
      </div>
    );
  }

  return (
    <div className="report-grid-cards" style={{ alignItems: 'start' }}>
      {lista.map((comp: any, idx: number) => {
        const cardRef = React.createRef<HTMLDivElement>();
        const detalle = comp.detalle || [];
        const nom = comp.nombre || comp.companiaNombre || `Receptoría #${comp.id}`;
        const prop = comp.propietario || '';
        const totalLitros = comp.totalLitros || detalle.reduce((acc: number, d: any) => acc + Number(d.litros || 0), 0);
        const precioUSD = Number(comp.precioLitroUSD || 0);
        const totalUSD = comp.totalUSD || totalLitros * precioUSD;
        const totalBs = comp.totalBs || totalUSD * tasaBcv;

        return (
          <div key={idx} ref={cardRef} className="report-card-demarcada">
            <table className="table-reporte-demarcada">
              <thead>
                <tr>
                  <th colSpan={3}>
                    {nom.toUpperCase()} {prop ? `- ${prop.toUpperCase()}` : ''}
                  </th>
                </tr>
                <tr>
                  <th style={{ width: '25%' }}>FECHA</th>
                  <th style={{ width: '25%' }}>LITROS</th>
                  <th style={{ width: '50%' }}>OBSERVACION</th>
                </tr>
              </thead>
              <tbody>
                {detalle.length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ color: '#94a3b8', fontStyle: 'italic', padding: '16px' }}>
                      Sin registros en este período
                    </td>
                  </tr>
                ) : (
                  detalle.map((d: any, dIdx: number) => (
                    <tr key={dIdx}>
                      <td>{formatearFechaLocal(d.fecha)}</td>
                      <td style={{ fontWeight: 800 }}>{formatearNumero(d.litros)}</td>
                      <td className="text-left">{limpiarObservacionFinca(d.observacion) || '-'}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td>TOTAL</td>
                  <td>{formatearNumero(totalLitros)}</td>
                  <td>$ {formatearNumero(precioUSD, 4)}</td>
                </tr>
                <tr>
                  <td>Valor Dolar</td>
                  <td>$ {formatearNumero(totalUSD, 2)}</td>
                  <td>&nbsp;</td>
                </tr>
                <tr>
                  <td>Valor Bs</td>
                  <td>Bs. {formatearNumero(totalBs, 2)}</td>
                  <td>Tasa: {formatearNumero(tasaBcv, 4)}</td>
                </tr>
              </tfoot>
            </table>

            <div className="no-capture" style={{ marginTop: '14px', display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="btn-exportar-card"
                onClick={() => {
                  if (cardRef.current) {
                    onExportarExcel(cardRef.current.innerHTML, `Receptoria_${nom.replace(/\s+/g, '_')}_${fechaDesde}`);
                  }
                }}
              >
                <i className="fa-solid fa-file-excel"></i> Exportar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onCapturar(cardRef.current, `Receptoria_${nom.replace(/\s+/g, '_')}_${fechaDesde}`)}
                style={{
                  background: 'linear-gradient(135deg, #0284c7, #2563eb)',
                  border: 'none',
                  color: '#ffffff',
                  fontWeight: 700,
                  padding: '6px 14px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className="fa-solid fa-camera"></i> Capturar Imagen
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

// --- 3. RENDER REPORTE FINCAS (1:1 EXACTO V2_3_11_26) ---
const RenderReporteFincas: React.FC<{
  data: any[];
  fechaDesde: string;
  fechaHasta: string;
  tasaBcv: number;
  mostrarAdelanto: boolean;
  adelantosManuales: Record<number, number>;
  mostrarConsolidadoManual: boolean;
  onToggleAdelanto: () => void;
  onToggleConsolidado: () => void;
  onCapturar: (el: HTMLElement | null, titulo: string) => void;
  onExportarExcel: (html: string, nombre: string) => void;
  onAjustarPrecioAcida: (id: number, nombre: string, precioActual?: number) => void;
  onAjustarAdelantoManual: (id: number, nombre: string, actual: number) => void;
}> = ({
  data,
  fechaDesde,
  fechaHasta,
  tasaBcv,
  mostrarAdelanto,
  adelantosManuales,
  mostrarConsolidadoManual,
  onToggleAdelanto,
  onToggleConsolidado,
  onCapturar,
  onExportarExcel,
  onAjustarPrecioAcida,
  onAjustarAdelantoManual,
}) => {
  const hasBufala = useAuthStore((state) => state.hasTenantModule('MOD_LECHE_BUFALA'));
  const fincasList = Array.isArray(data) ? data : [];
  const consolidadoCardRef = useRef<HTMLDivElement>(null);
  const reporteContainerRef = useRef<HTMLDivElement>(null);

  if (fincasList.length === 0) {
    return (
      <div style={{ textAlign: 'center', padding: '40px', background: '#ffffff', borderRadius: '12px', border: '1px dashed #cbd5e1', color: '#64748b' }}>
        <i className="fa-solid fa-cow" style={{ fontSize: '32px', marginBottom: '10px', display: 'block', color: '#94a3b8' }}></i>
        No se encontraron registros de recolección en fincas en el rango seleccionado ({formatearFechaLocal(fechaDesde)} al {formatearFechaLocal(fechaHasta)}).
      </div>
    );
  }

  // Desglose de cada finca según algoritmo exacto 1:1 V2_3_11_26
  const cardsArray = fincasList.map((finca: any) => {
    const detalle = finca.detalle || finca.Detalle || [];
    let totalLitrosBuena = 0;
    let totalLitrosMala = 0;

    detalle.forEach((d: any) => {
      const obs = (d.observacion || d.Observacion || '').toUpperCase();
      const isAcida = Boolean(d.esAcida) || obs.includes('ACID') || obs.includes('MALA') || String(d.tipoLeche || '').includes('ACID');
      const lts = Number(d.litros || d.Litros || 0);

      if (isAcida) {
        totalLitrosMala += lts;
      } else {
        totalLitrosBuena += lts;
      }
    });

    const nomOriginal = (finca.nombre || finca.Nombre || '').trim();
    const soloNombreFinca = nomOriginal.split(' - ')[0].split(' (')[0].trim().toUpperCase();
    const precioBuena = Number(finca.precioLitroUSD ?? finca.PrecioLitroUSD ?? 0);
    const tienePrecioAcida = Number(finca.precioLitroAcidaUSD || finca.PrecioLitroAcidaUSD || 0) > 0;
    const precioMala = tienePrecioAcida ? Number(finca.precioLitroAcidaUSD || finca.PrecioLitroAcidaUSD) : 0;
    const tasaFinca = Number(tasaBcv > 0 ? tasaBcv : (finca.tasaBcv || finca.TasaBcv || 0));

    const usdBuena = totalLitrosBuena * precioBuena;
    const usdMala = totalLitrosMala * (tienePrecioAcida ? precioMala : 0);
    const fincaTotalUSD = usdBuena + usdMala;
    const fincaTotalBs = fincaTotalUSD * tasaFinca;

    // Cálculo de Adelantos (Automático o Manual Ajustado)
    const adelantoManual = adelantosManuales[finca.id] !== undefined
      ? adelantosManuales[finca.id]
      : Number(finca.totalAdelantosUSD || finca.TotalAdelantosUSD || 0);

    const adelantoUSD = adelantoManual;
    const adelantoBs = (Number(finca.totalAdelantosBs || 0) > 0 && adelantosManuales[finca.id] === undefined)
      ? Number(finca.totalAdelantosBs)
      : (adelantoUSD * tasaFinca);

    const fincaNetoUSD = Math.max(0, fincaTotalUSD - adelantoUSD);
    const fincaNetoBs = Math.max(0, fincaTotalBs - adelantoBs);

    const nomNorm = nomOriginal.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
    const tieneBufalaDto = Boolean(finca.tieneBufala ?? finca.TieneBufala);
    const tieneVacaDto = Boolean(finca.tieneVaca ?? finca.TieneVaca);
    const totalLitrosBufalaDto = Number(finca.totalLitrosBufala ?? finca.TotalLitrosBufala ?? 0);
    const totalLitrosVacaDto = Number(finca.totalLitrosVaca ?? finca.TotalLitrosVaca ?? 0);
    const esBufala =
      hasBufala &&
      ((tieneBufalaDto && !tieneVacaDto) ||
        (totalLitrosBufalaDto > 0 && totalLitrosVacaDto === 0) ||
        nomOriginal.includes('(Búfala)') ||
        nomOriginal.includes('(Bufala)') ||
        nomNorm.includes('BUFAL') ||
        (precioBuena === 0 && Number(finca.precioBufalaLitroUSD || finca.PrecioBufalaLitroUSD || 0) > 0));

    return {
      id: String(finca.id ?? finca.Id ?? ''),
      numericId: Number(finca.id ?? finca.Id ?? 0),
      raw: finca,
      nombreOriginal: nomOriginal,
      soloNombreFinca,
      propietario: (finca.propietario || finca.Propietario || '').trim().toUpperCase(),
      esBufala,
      detalle,
      totalLitrosBuena,
      totalLitrosMala,
      totalLitros: totalLitrosBuena + totalLitrosMala,
      precioBuena,
      tienePrecioAcida,
      precioMala,
      tasaBCV: tasaFinca,
      usdBuena,
      usdMala,
      fincaTotalUSD,
      fincaTotalBs,
      adelantoUSD,
      adelantoBs,
      fincaNetoUSD,
      fincaNetoBs,
    };
  });

  const cardObj1 = cardsArray[0] || null;
  const cardObj2 = cardsArray[1] || null;
  const tieneDosTablas = Boolean(cardObj1 && cardObj2);

  // Grand Totals Consolidados (1:1 V2_3_11_26) - Sumar estrictamente las 2 fincas seleccionadas
  let grandTotalLitrosBuena = 0;
  let grandTotalLitrosMala = 0;
  let grandTotalUSD = 0;
  let grandTotalBs = 0;
  let grandTotalAdelantosUSD = 0;
  let grandTotalAdelantosBs = 0;

  const fincasParaConsolidar = tieneDosTablas ? [cardObj1, cardObj2].filter(Boolean) : cardsArray;
  fincasParaConsolidar.forEach((f) => {
    grandTotalLitrosBuena += f.totalLitrosBuena;
    grandTotalLitrosMala += f.totalLitrosMala;
    grandTotalUSD += f.fincaTotalUSD;
    grandTotalBs += f.fincaTotalBs;
    grandTotalAdelantosUSD += f.adelantoUSD;
    grandTotalAdelantosBs += f.adelantoBs;
  });

  const consolidadoNetoUSD = Math.max(0, grandTotalUSD - grandTotalAdelantosUSD);
  const consolidadoNetoBs = Math.max(0, grandTotalBs - grandTotalAdelantosBs);

  const saldoDeudaUSD = grandTotalAdelantosUSD > grandTotalUSD ? (grandTotalAdelantosUSD - grandTotalUSD) : 0;
  const saldoDeudaBs = grandTotalAdelantosBs > grandTotalBs ? (grandTotalAdelantosBs - grandTotalBs) : 0;
  const tieneSaldoDeudor = saldoDeudaUSD > 0.001 || saldoDeudaBs > 0.01;
  const tieneGrandTotalMala = grandTotalLitrosMala > 0;

  const prop1 = (cardObj1?.propietario || '').trim().toUpperCase();
  const prop2 = (cardObj2?.propietario || '').trim().toUpperCase();
  const cleanNom1 = (cardObj1?.nombreOriginal || '').replace(/BUFALA|BUFALO|\(VACA\)|\(BUFALA\)/gi, '').trim().toUpperCase();
  const cleanNom2 = (cardObj2?.nombreOriginal || '').replace(/BUFALA|BUFALO|\(VACA\)|\(BUFALA\)/gi, '').trim().toUpperCase();
  const sonMismoPropietario = Boolean(cardObj1 && cardObj2 && (
    (prop1 !== '' && prop1 === prop2) ||
    (cleanNom1.length > 3 && cleanNom1 === cleanNom2)
  ));

  let objVaca: any = null;
  let objBufala: any = null;
  if (cardObj1?.esBufala && !cardObj2?.esBufala) {
    objBufala = cardObj1;
    objVaca = cardObj2;
  } else if (cardObj2?.esBufala && !cardObj1?.esBufala) {
    objBufala = cardObj2;
    objVaca = cardObj1;
  }
  const esCasoVacaBufala = hasBufala && Boolean(objVaca && objBufala);

  const consolidadoTitulo = esCasoVacaBufala
    ? `LIQUIDACIÓN CONSOLIDADA (VACA + BÚFALA) • ${cardObj1?.propietario || cleanNom1}`
    : (sonMismoPropietario 
        ? `SUMA TOTAL CONSOLIDADA EN BS • ${cardObj1?.propietario || cleanNom1}`
        : 'SUMA TOTAL CONSOLIDADA EN BS (AMBAS FINCAS)');

  const mostrarConsolidadoCard = tieneDosTablas && (sonMismoPropietario || mostrarConsolidadoManual);

  return (
    <div ref={reporteContainerRef}>
      {/* 1:1 ACTION HEADER IDENTICO A V2_3_11_26 */}
      <div
        className="report-action-header no-capture"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          background: '#ffffff',
          border: '1.5px solid #cbd5e1',
          padding: '14px 20px',
          borderRadius: '12px',
          marginBottom: '18px',
          boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
        <div style={{ fontWeight: 800, fontSize: '15px', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              background: '#eff6ff',
              color: '#2563eb',
              width: '36px',
              height: '36px',
              borderRadius: '8px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '18px',
            }}
          >
            <i className="fa-solid fa-cow"></i>
          </div>
          <div>
            <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a' }}>
              Reporte de Fincas ({formatearFechaLocal(fechaDesde)} al {formatearFechaLocal(fechaHasta)})
            </div>
            <small style={{ color: sonMismoPropietario ? '#047857' : '#64748b', fontSize: '12px', fontWeight: 700 }}>
              {tieneDosTablas ? (
                sonMismoPropietario ? (
                  <>
                    <i className="fa-solid fa-circle-check" style={{ color: '#047857', marginRight: '4px' }}></i>
                    {esCasoVacaBufala ? 'Reporte Separado de Leche (VACA + BÚFALA)' : 'Fincas del Mismo Propietario'} ({cardObj1?.propietario || cleanNom1})
                  </>
                ) : (
                  'Comparativa de 2 Fincas (Propietarios Distintos)'
                )
              ) : (
                'Vista de Recolección Individual'
              )}
            </small>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="btn"
            id="btnToggleAdelantoFincas"
            onClick={onToggleAdelanto}
            style={{
              background: mostrarAdelanto ? 'linear-gradient(135deg, #d97706, #b45309)' : 'linear-gradient(135deg, #475569, #334155)',
              color: '#ffffff',
              fontWeight: 800,
              padding: '9px 18px',
              borderRadius: '8px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              border: 'none',
              cursor: 'pointer',
              boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
            }}
            title="Activar / Desactivar cálculo de adelantos en el reporte"
          >
            <i className="fa-solid fa-hand-holding-dollar"></i> {mostrarAdelanto ? 'Adelanto: ACTIVADO' : 'Mostrar Adelanto (Opcional)'}
          </button>

          {tieneDosTablas && (
            <>
              {!sonMismoPropietario && (
                <button
                  type="button"
                  className="btn"
                  id="btnSumarTotalesOpcional"
                  onClick={onToggleConsolidado}
                  style={{
                    background: 'linear-gradient(135deg, #047857, #065f46)',
                    color: '#ffffff',
                    fontWeight: 800,
                    padding: '9px 18px',
                    borderRadius: '8px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    border: 'none',
                    cursor: 'pointer',
                    boxShadow: '0 2px 6px rgba(4,120,87,0.3)',
                  }}
                >
                  <i className={`fa-solid ${mostrarConsolidadoManual ? 'fa-eye-slash' : 'fa-calculator'}`}></i>
                  {mostrarConsolidadoManual ? 'Ocultar Suma' : 'Sumar Totales (Opcional)'}
                </button>
              )}
              <button
                type="button"
                className="btn"
                onClick={() => window.print()}
                style={{
                  background: 'linear-gradient(135deg, #1e293b, #0f172a)',
                  color: '#ffffff',
                  fontWeight: 800,
                  padding: '9px 18px',
                  borderRadius: '8px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  border: 'none',
                  cursor: 'pointer',
                  boxShadow: '0 2px 6px rgba(15,23,42,0.3)',
                }}
              >
                <i className="fa-solid fa-print"></i> Imprimir Ambas Tablas
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => onCapturar(reporteContainerRef.current, `Consolidado_Fincas_${fechaDesde}_al_${fechaHasta}`)}
                style={{
                  background: 'linear-gradient(135deg, #0284c7, #2563eb)',
                  color: '#ffffff',
                  fontWeight: 800,
                  padding: '9px 18px',
                  borderRadius: '8px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  border: 'none',
                  cursor: 'pointer',
                  boxShadow: '0 2px 6px rgba(37,99,235,0.3)',
                }}
              >
                <i className="fa-solid fa-camera"></i> Capturar Imagen Ambas
              </button>
            </>
          )}
        </div>
      </div>

      {/* GRID DE TABLAS INDIVIDUALES (1:1 V2_3_11_26) */}
      <div
        className="report-grid-cards"
        style={{
          display: 'grid',
          gridTemplateColumns: tieneDosTablas ? 'repeat(auto-fit, minmax(420px, 1fr))' : 'minmax(320px, 640px)',
          justifyContent: tieneDosTablas ? 'stretch' : 'center',
          alignItems: 'start',
          gap: '20px',
        }}
      >
        {[cardObj1, cardObj2].filter(Boolean).map((finca) => {
          const cardRef = React.createRef<HTMLDivElement>();
          const tieneLecheMala = finca.totalLitrosMala > 0;
          const tieneAdelantoEstaFinca = finca.adelantoUSD > 0;

          const cardHeaderBg = finca.esBufala
            ? 'linear-gradient(135deg, #065f46 0%, #047857 100%)'
            : 'linear-gradient(135deg, #1e3a5f 0%, #0f172a 100%)';

          return (
            <div
              key={finca.id}
              ref={cardRef}
              className="report-card-demarcada"
              style={{
                background: '#ffffff',
                border: '1.5px solid #cbd5e1',
                borderRadius: '12px',
                boxShadow: '0 4px 16px rgba(0,0,0,0.06)',
                marginBottom: '24px',
                overflow: 'hidden',
              }}
            >
              <div className="table-responsive" style={{ margin: 0, border: 'none' }}>
                <table className="table-reporte-demarcada" style={{ width: '100%', marginBottom: 0, borderCollapse: 'collapse' }}>
                  <thead>
                    <tr>
                      <th
                        colSpan={3}
                        style={{
                          background: cardHeaderBg,
                          color: '#ffffff',
                          fontSize: '15px',
                          fontWeight: 900,
                          textAlign: 'center',
                          padding: '12px 14px',
                          letterSpacing: '0.03em',
                          border: '2px solid #000000',
                        }}
                      >
                        <span style={{ color: '#ffffff', fontWeight: 900, fontSize: '15px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
                          {finca.soloNombreFinca} ({finca.esBufala ? 'LECHE DE BÚFALA' : 'LECHE DE VACA'})
                        </span>
                      </th>
                    </tr>
                    <tr style={{ background: '#e2e8f0', color: '#000000', fontWeight: 900, fontSize: '12px' }}>
                      <th style={{ width: '33%', textAlign: 'center', padding: '9px 8px', background: '#e2e8f0', color: '#000000', fontWeight: 900, border: '1.5px solid #000000' }}>
                        FECHA
                      </th>
                      <th style={{ width: '33%', textAlign: 'center', padding: '9px 8px', background: '#e2e8f0', color: '#000000', fontWeight: 900, border: '1.5px solid #000000' }}>
                        LITROS
                      </th>
                      <th style={{ width: '34%', textAlign: 'center', padding: '9px 8px', background: '#e2e8f0', color: '#000000', fontWeight: 900, border: '1.5px solid #000000' }}>
                        OBSERVACION
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {finca.detalle.length === 0 ? (
                      <tr>
                        <td colSpan={3} style={{ color: '#94a3b8', fontStyle: 'italic', padding: '16px', textAlign: 'center', border: '1px solid #000000' }}>
                          Sin registros en este período
                        </td>
                      </tr>
                    ) : (
                      finca.detalle.map((d: any, dIdx: number) => {
                        const obs = (d.observacion || d.Observacion || '').toUpperCase();
                        const isAcida = Boolean(d.esAcida) || obs.includes('ACID') || obs.includes('MALA') || String(d.tipoLeche || '').includes('ACID');
                        let obsLimpia = limpiarObservacionFinca(d.observacion || d.Observacion || '');
                        let obsDisplay = obsLimpia;
                        if (isAcida) {
                          if (!obsLimpia.toUpperCase().includes('ACID') && !obsLimpia.toUpperCase().includes('MALA')) {
                            obsDisplay = obsLimpia ? `ÁCIDA - ${obsLimpia}` : 'ÁCIDA';
                          }
                        }

                        return (
                          <tr key={dIdx} style={{ borderBottom: '1px solid #000000' }}>
                            <td style={{ fontWeight: 700, color: '#000000', textAlign: 'center', border: '1px solid #000000', padding: '8px 10px' }}>
                              {formatearFechaLocal(d.fecha)}
                            </td>
                            <td style={{ fontWeight: 900, color: '#000000', textAlign: 'center', border: '1px solid #000000', padding: '8px 10px' }}>
                              {formatearNumero(Number(d.litros || d.Litros || 0))}
                            </td>
                            <td
                              style={{
                                color: isAcida ? '#dc2626' : '#000000',
                                fontWeight: isAcida ? 900 : 700,
                                textAlign: 'left',
                                border: '1px solid #000000',
                                padding: '8px 10px',
                              }}
                            >
                              {obsDisplay || '-'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>

                  {/* TFOOT EXACTO 1:1 V2_3_11_26 CON COLOR CORPORATIVO #047857 */}
                  <tfoot style={{ background: '#047857', color: '#ffffff', fontWeight: 800 }}>
                    <tr style={{ borderTop: '1.5px solid #000000' }}>
                      <td style={{ color: '#ffffff', fontWeight: 800, textAlign: 'left', padding: '7px 10px', border: '1px solid #000000' }}>
                        {tieneLecheMala ? 'TOTAL BUENA' : 'TOTAL'}
                      </td>
                      <td style={{ fontSize: '13.5px', fontWeight: 800, color: '#ffffff', textAlign: 'center', padding: '7px 10px', border: '1px solid #000000' }}>
                        {formatearNumero(finca.totalLitrosBuena)}
                      </td>
                      <td style={{ fontWeight: 800, color: '#ffffff', textAlign: 'right', padding: '7px 10px', border: '1px solid #000000' }}>
                        $ {formatearNumero(finca.precioBuena, 2)} / Lt
                      </td>
                    </tr>

                    {tieneLecheMala && (
                      <tr style={{ background: 'rgba(0,0,0,0.12)' }}>
                        <td style={{ color: '#fef08a', fontWeight: 800, textAlign: 'left', padding: '7px 10px', border: '1px solid #000000' }}>
                          TOTAL MALA/ACIDA
                        </td>
                        <td style={{ fontSize: '13.5px', fontWeight: 800, color: '#fef08a', textAlign: 'center', padding: '7px 10px', border: '1px solid #000000' }}>
                          {formatearNumero(finca.totalLitrosMala)}
                        </td>
                        <td style={{ fontWeight: 800, color: '#fef08a', textAlign: 'right', padding: '7px 10px', border: '1px solid #000000' }}>
                          $ {formatearNumero(finca.tienePrecioAcida ? finca.precioMala : 0, 2)} / Lt
                        </td>
                      </tr>
                    )}

                    <tr>
                      <td style={{ color: '#ffffff', fontWeight: 800, textAlign: 'left', padding: '7px 10px', border: '1px solid #000000' }}>
                        {mostrarAdelanto && tieneAdelantoEstaFinca ? 'Valor Dólar Bruto' : 'Valor Dolar'}
                      </td>
                      <td style={{ fontSize: '13.5px', fontWeight: 800, color: '#ffffff', textAlign: 'center', padding: '7px 10px', border: '1px solid #000000' }}>
                        {formatearNumero(finca.fincaTotalUSD, 2)}
                      </td>
                      <td style={{ border: '1px solid #000000' }}>&nbsp;</td>
                    </tr>

                    {mostrarAdelanto && tieneAdelantoEstaFinca && (
                      <tr style={{ background: 'rgba(220, 38, 38, 0.28)', borderTop: '1px solid #000000', borderBottom: '1px solid #000000' }}>
                        <td style={{ color: '#fee2e2', fontWeight: 900, textAlign: 'left', padding: '7px 10px', border: '1px solid #000000' }}>
                          <i className="fa-solid fa-circle-minus" style={{ color: '#f87171', marginRight: '3px' }}></i> (-) Adelanto USD
                          <button
                            type="button"
                            className="no-capture"
                            onClick={() => onAjustarAdelantoManual(finca.numericId, finca.soloNombreFinca, finca.adelantoUSD)}
                            style={{
                              background: '#ffffff',
                              border: '1px solid #fca5a5',
                              color: '#dc2626',
                              fontSize: '10px',
                              fontWeight: 800,
                              borderRadius: '4px',
                              padding: '2px 6px',
                              marginLeft: '6px',
                              cursor: 'pointer',
                              boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
                            }}
                            title="Editar monto de adelanto"
                          >
                            <i className="fa-solid fa-pen"></i>
                          </button>
                        </td>
                        <td style={{ textAlign: 'center', padding: '7px 10px', border: '1px solid #000000' }}>
                          <span
                            style={{
                              background: '#ffffff',
                              color: '#dc2626',
                              padding: '3px 8px',
                              borderRadius: '4px',
                              fontWeight: 900,
                              fontSize: '13.5px',
                              boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                              display: 'inline-block',
                            }}
                          >
                            -{formatearNumero(finca.adelantoUSD, 2)}
                          </span>
                        </td>
                        <td style={{ fontSize: '11.5px', fontWeight: 800, color: '#ffffff', textAlign: 'right', padding: '7px 10px', border: '1px solid #000000' }}>
                          Neto: ${formatearNumero(finca.fincaNetoUSD, 2)}
                        </td>
                      </tr>
                    )}

                    <tr>
                      <td style={{ color: '#ffffff', fontWeight: 800, textAlign: 'left', padding: '7px 10px', border: '1px solid #000000' }}>
                        {mostrarAdelanto && tieneAdelantoEstaFinca ? 'Valor Bs Bruto' : 'Valor Bs'}
                      </td>
                      <td style={{ fontSize: '13.5px', fontWeight: 800, color: '#ffffff', textAlign: 'center', padding: '7px 10px', border: '1px solid #000000' }}>
                        {formatearNumero(finca.fincaTotalBs, 2)}
                      </td>
                      <td style={{ fontWeight: 800, color: '#ffffff', textAlign: 'right', padding: '7px 10px', border: '1px solid #000000' }}>
                        {formatearNumero(finca.tasaBCV, 4)}
                      </td>
                    </tr>

                    {mostrarAdelanto && (
                      <tr style={{ borderTop: '2px solid #000000', borderBottom: '2px solid #000000', background: 'rgba(0,0,0,0.32)' }}>
                        <td style={{ color: '#6ee7b7', fontWeight: 900, textAlign: 'left', padding: '8px 10px', fontSize: '13.5px', border: '1px solid #000000' }}>
                          TOTAL NETO BS
                        </td>
                        <td style={{ fontSize: '15px', fontWeight: 900, color: '#6ee7b7', textAlign: 'center', padding: '8px 10px', border: '1px solid #000000' }}>
                          {formatearNumero(tieneAdelantoEstaFinca ? finca.fincaNetoBs : finca.fincaTotalBs, 2)}
                        </td>
                        {tieneAdelantoEstaFinca ? (
                          <td style={{ textAlign: 'right', padding: '8px 10px', border: '1px solid #000000' }}>
                            <span
                              style={{
                                background: '#ffffff',
                                color: '#dc2626',
                                padding: '3px 8px',
                                borderRadius: '4px',
                                fontWeight: 900,
                                fontSize: '12px',
                                boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                                display: 'inline-block',
                              }}
                            >
                              (-) {formatearNumero(finca.adelantoBs, 2)} Bs
                            </span>
                          </td>
                        ) : (
                          <td style={{ border: '1px solid #000000' }}>&nbsp;</td>
                        )}
                      </tr>
                    )}
                  </tfoot>
                </table>
              </div>

              {/* ACCIONES DE CADA CARD */}
              <div style={{ padding: '12px 16px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {tieneLecheMala && (
                  <button
                    type="button"
                    className="no-capture"
                    onClick={() => onAjustarPrecioAcida(finca.numericId, finca.soloNombreFinca, finca.tienePrecioAcida ? finca.precioMala : 0)}
                    title={`Editar precio de leche ácida para ${finca.soloNombreFinca}`}
                    style={{
                      background: '#f59e0b',
                      border: 'none',
                      color: '#ffffff',
                      fontWeight: 700,
                      padding: '7px 14px',
                      borderRadius: '6px',
                      fontSize: '12.5px',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 2px 6px rgba(245,158,11,0.28)',
                    }}
                  >
                    <i className="fa-solid fa-pen-to-square"></i> Precio Ácida
                  </button>
                )}
                <button
                  type="button"
                  className="btn-exportar-card no-capture"
                  onClick={() => {
                    if (cardRef.current) {
                      onExportarExcel(cardRef.current.innerHTML, `Finca_${finca.soloNombreFinca}_${fechaDesde}`);
                    }
                  }}
                  title={`Exportar ${finca.soloNombreFinca} a Excel`}
                  style={{
                    background: '#059669',
                    border: 'none',
                    color: '#ffffff',
                    fontWeight: 700,
                    padding: '7px 15px',
                    borderRadius: '6px',
                    fontSize: '12.5px',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 2px 6px rgba(5,150,105,0.25)',
                  }}
                >
                  <i className="fa-solid fa-file-excel"></i> Exportar
                </button>
                <button
                  type="button"
                  className="btn-captura-card no-capture"
                  onClick={() => onCapturar(cardRef.current, `Finca_${finca.soloNombreFinca}_${fechaDesde}`)}
                  title={`Capturar imagen de la tabla ${finca.soloNombreFinca}`}
                  style={{
                    background: 'linear-gradient(135deg, #0284c7, #2563eb)',
                    border: 'none',
                    color: '#ffffff',
                    fontWeight: 700,
                    padding: '7px 15px',
                    borderRadius: '6px',
                    fontSize: '12.5px',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 2px 6px rgba(37,99,235,0.3)',
                  }}
                >
                  <i className="fa-solid fa-camera"></i> Capturar Imagen
                </button>
                {mostrarAdelanto && finca.adelantoUSD > 0 && (
                  <button
                    type="button"
                    className="no-capture"
                    onClick={() => onAjustarAdelantoManual(finca.numericId, finca.soloNombreFinca, finca.adelantoUSD)}
                    style={{
                      background: '#fffbeb',
                      color: '#b45309',
                      border: '1px solid #fde68a',
                      fontWeight: 800,
                      padding: '6px 12px',
                      borderRadius: '6px',
                      fontSize: '12px',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                    title="Ver Detalle de Adelanto"
                  >
                    <i className="fa-solid fa-receipt"></i> Adelanto: ${formatearNumero(finca.adelantoUSD, 2)}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* TARJETA CONSOLIDADA (1:1 EXACTO V2_3_11_26) */}
      {mostrarConsolidadoCard && (
        <div
          ref={consolidadoCardRef}
          id="cardConsolidadoAmbasFincas"
          style={{
            background: 'linear-gradient(135deg, #065f46 0%, #047857 100%)',
            border: '2px solid #047857',
            color: '#ffffff',
            padding: '20px 24px',
            borderRadius: '12px',
            marginTop: '20px',
            boxShadow: '0 4px 14px rgba(4,120,87,0.3)',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '14px',
              borderBottom: '1px solid rgba(255,255,255,0.25)',
              paddingBottom: '10px',
              flexWrap: 'wrap',
              gap: '10px',
            }}
          >
            <h3
              style={{
                color: '#ffffff',
                fontSize: '16.5px',
                margin: 0,
                fontWeight: 900,
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <i className="fa-solid fa-calculator" style={{ color: '#a7f3d0' }}></i> {consolidadoTitulo}
            </h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span
                style={{
                  background: 'rgba(255,255,255,0.2)',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '12.5px',
                  padding: '5px 14px',
                  borderRadius: '6px',
                  border: '1px solid rgba(255,255,255,0.3)',
                }}
              >
                Tasa BCV: {formatearNumero(tasaBcv, 4)} Bs/USD
              </span>
              <button
                type="button"
                className="btn btn-sm no-capture"
                onClick={() => onCapturar(consolidadoCardRef.current, `Consolidado_Ambas_Fincas_${fechaDesde}`)}
                style={{
                  background: 'rgba(255,255,255,0.25)',
                  color: '#ffffff',
                  border: '1px solid rgba(255,255,255,0.4)',
                  fontWeight: 800,
                  padding: '5px 12px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className="fa-solid fa-camera"></i> Capturar Consolidado
              </button>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: esCasoVacaBufala
                ? mostrarAdelanto
                  ? 'repeat(auto-fit, minmax(180px, 1fr))'
                  : 'repeat(auto-fit, minmax(180px, 1fr))'
                : 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: '14px',
              textAlign: 'center',
            }}
          >
            {esCasoVacaBufala ? (
              <>
                <div
                  style={{
                    background: 'rgba(30,64,175,0.25)',
                    padding: '12px',
                    borderRadius: '8px',
                    border: '1.5px solid rgba(147,197,253,0.4)',
                  }}
                >
                  <small style={{ color: '#bfdbfe', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase' }}>
                    <i className="fa-solid fa-cow"></i> Litros VACA
                  </small>
                  <div style={{ fontSize: '18px', fontWeight: 900, color: '#ffffff', marginTop: '4px' }}>
                    {formatearNumero(objVaca.totalLitros)} Lts
                  </div>
                  <small style={{ fontSize: '10.5px', color: '#bfdbfe', fontWeight: 700 }}>
                    ${formatearNumero(objVaca.fincaTotalUSD, 2)}
                  </small>
                </div>
                <div
                  style={{
                    background: 'rgba(6,95,70,0.3)',
                    padding: '12px',
                    borderRadius: '8px',
                    border: '1.5px solid rgba(167,243,208,0.4)',
                  }}
                >
                  <small style={{ color: '#a7f3d0', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase' }}>
                    <i className="fa-solid fa-leaf"></i> Litros BÚFALA
                  </small>
                  <div style={{ fontSize: '18px', fontWeight: 900, color: '#ffffff', marginTop: '4px' }}>
                    {formatearNumero(objBufala.totalLitros)} Lts
                  </div>
                  <small style={{ fontSize: '10.5px', color: '#a7f3d0', fontWeight: 700 }}>
                    ${formatearNumero(objBufala.fincaTotalUSD, 2)}
                  </small>
                </div>
              </>
            ) : (
              <>
                <div
                  style={{
                    background: 'rgba(255,255,255,0.12)',
                    padding: '12px',
                    borderRadius: '8px',
                    border: '1px solid rgba(255,255,255,0.15)',
                  }}
                >
                  <small style={{ color: '#a7f3d0', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase' }}>
                    {tieneGrandTotalMala ? 'Total Litros Buena' : 'Total Litros'}
                  </small>
                  <div style={{ fontSize: '19px', fontWeight: 900, color: '#ffffff', marginTop: '4px' }}>
                    {formatearNumero(grandTotalLitrosBuena)} Lts
                  </div>
                </div>

                {tieneGrandTotalMala && (
                  <div
                    style={{
                      background: 'rgba(255,255,255,0.12)',
                      padding: '12px',
                      borderRadius: '8px',
                      border: '1.5px solid rgba(255,255,255,0.15)',
                    }}
                  >
                    <small style={{ color: '#fca5a5', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase' }}>
                      Total Litros Mala / Ácida
                    </small>
                    <div style={{ fontSize: '19px', fontWeight: 900, color: '#ffffff', marginTop: '4px' }}>
                      {formatearNumero(grandTotalLitrosMala)} Lts
                    </div>
                  </div>
                )}
              </>
            )}

            <div
              style={{
                background: 'rgba(255,255,255,0.12)',
                padding: '12px',
                borderRadius: '8px',
                border: '1px solid rgba(255,255,255,0.15)',
              }}
            >
              <small style={{ color: '#93c5fd', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase' }}>
                {mostrarAdelanto ? 'Total Bruto USD' : 'Total Consolidado USD'}
              </small>
              <div style={{ fontSize: '19px', fontWeight: 900, color: '#ffffff', marginTop: '4px' }}>
                ${formatearNumero(grandTotalUSD, 2)}
              </div>
              <small style={{ fontSize: '10.5px', color: '#bfdbfe', fontWeight: 700 }}>
                Bs. {formatearNumero(grandTotalBs, 2)}
              </small>
            </div>

            {mostrarAdelanto && (
              <div
                style={{
                  background: 'rgba(239,68,68,0.22)',
                  padding: '12px',
                  borderRadius: '8px',
                  border: '1.5px solid rgba(248,113,113,0.35)',
                }}
              >
                <small style={{ color: '#fecaca', fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase' }}>
                  (-) Total Adelantos
                </small>
                <div style={{ fontSize: '17px', fontWeight: 900, color: '#ffffff', marginTop: '4px' }}>
                  -${formatearNumero(grandTotalAdelantosUSD, 2)}
                </div>
                <small style={{ fontSize: '10.5px', color: '#fecaca', fontWeight: 700 }}>
                  -Bs. {formatearNumero(grandTotalAdelantosBs, 2)}
                </small>
                {tieneSaldoDeudor && (
                  <div
                    style={{
                      marginTop: '5px',
                      paddingTop: '5px',
                      borderTop: '1px dashed rgba(254,202,202,0.4)',
                      fontSize: '11px',
                      color: '#fef08a',
                      fontWeight: 800,
                    }}
                  >
                    Deuda Restante: -${formatearNumero(saldoDeudaUSD, 2)}
                    <br />
                    <span style={{ fontSize: '10px', color: '#fca5a5' }}>
                      (-Bs. {formatearNumero(saldoDeudaBs, 2)})
                    </span>
                  </div>
                )}
              </div>
            )}

            <div
              style={{
                background: tieneSaldoDeudor
                  ? 'rgba(220,38,38,0.35)'
                  : mostrarAdelanto
                  ? 'rgba(255,255,255,0.32)'
                  : 'rgba(255,255,255,0.28)',
                padding: '12px',
                borderRadius: '8px',
                border: `2px solid ${tieneSaldoDeudor ? '#fca5a5' : '#ffffff'}`,
              }}
            >
              <small style={{ color: '#fef08a', fontSize: '11.5px', fontWeight: 900, textTransform: 'uppercase' }}>
                {mostrarAdelanto ? 'TOTAL NETO A PAGAR BS' : 'TOTAL MONTO BS'}
              </small>
              <div style={{ fontSize: '21px', fontWeight: 900, color: '#ffffff', marginTop: '4px' }}>
                Bs. {formatearNumero(mostrarAdelanto ? consolidadoNetoBs : grandTotalBs, 2)}
              </div>
              {mostrarAdelanto && (
                tieneSaldoDeudor ? (
                  <div style={{ fontSize: '11px', color: '#fee2e2', fontWeight: 800, marginTop: '3px' }}>
                    <i className="fa-solid fa-triangle-exclamation"></i> SALDO DEUDOR (-Bs. {formatearNumero(saldoDeudaBs, 2)})
                  </div>
                ) : (
                  <small style={{ fontSize: '11px', color: '#a7f3d0', fontWeight: 800 }}>
                    (Bruto Total: Bs. {formatearNumero(grandTotalBs, 2)})
                  </small>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// --- 4. RENDER REPORTE CHOFERES ---
const RenderReporteChoferes: React.FC<{
  data: any[];
  fechaDesde: string;
  fechaHasta: string;
  onCapturar: (el: HTMLElement | null, titulo: string) => void;
  onExportarExcel: (html: string, nombre: string) => void;
}> = ({ data, fechaDesde, fechaHasta, onCapturar, onExportarExcel }) => {
  const choferesList = Array.isArray(data) ? data : [];

  if (choferesList.length === 0) {
    return (
      <div style={{ textAlign: 'center', padding: '40px', background: '#ffffff', borderRadius: '12px', border: '1px dashed #cbd5e1', color: '#64748b' }}>
        No se encontraron registros de balance para los choferes en el rango seleccionado.
      </div>
    );
  }

  return (
    <div className="report-grid-cards" style={{ alignItems: 'start' }}>
      {choferesList.map((ch: any, idx: number) => {
        const cardRef = React.createRef<HTMLDivElement>();
        const detalle = ch.detalle || [];
        const nom = ch.nombre || `Chofer #${ch.id}`;
        const totalLitros = ch.totalLitros || 0;

        return (
          <div key={idx} ref={cardRef} className="report-card-demarcada">
            <table className="table-reporte-demarcada">
              <thead>
                <tr>
                  <th colSpan={3} style={{ background: 'linear-gradient(135deg, #0284c7, #2563eb)', color: '#ffffff' }}>
                    {nom.toUpperCase()}
                  </th>
                </tr>
                <tr>
                  <th style={{ width: '30%' }}>FECHA</th>
                  <th style={{ width: '35%' }}>LITROS</th>
                  <th style={{ width: '35%' }}>OBSERVACION</th>
                </tr>
              </thead>
              <tbody>
                {detalle.length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ color: '#94a3b8', fontStyle: 'italic', padding: '16px' }}>
                      Sin registros en este período
                    </td>
                  </tr>
                ) : (
                  detalle.map((d: any, dIdx: number) => {
                    const lts = Number(d.litros || 0);
                    let bgCol = '';
                    let textCol = '#334155';
                    let txt = '0';
                    if (lts < 0) {
                      bgCol = '#fee2e2';
                      textCol = '#dc2626';
                      txt = `-${formatearNumero(Math.abs(lts))}`;
                    } else if (lts > 0) {
                      bgCol = '#dcfce7';
                      textCol = '#16a34a';
                      txt = `+${formatearNumero(lts)}`;
                    }

                    return (
                      <tr key={dIdx}>
                        <td>{formatearFechaLocal(d.fecha)}</td>
                        <td style={{ background: bgCol, color: textCol, fontWeight: 800 }}>{txt}</td>
                        <td className="text-left">{limpiarObservacionFinca(d.observacion)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td>TOTAL</td>
                  <td
                    style={{
                      background: totalLitros < 0 ? '#ef4444' : totalLitros > 0 ? '#10b981' : '#64748b',
                      color: '#ffffff',
                      fontWeight: 900,
                    }}
                  >
                    {totalLitros > 0 ? `+${formatearNumero(totalLitros)}` : formatearNumero(totalLitros)}
                  </td>
                  <td>&nbsp;</td>
                </tr>
              </tfoot>
            </table>

            <div className="no-capture" style={{ marginTop: '14px', display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="btn-exportar-card"
                onClick={() => {
                  if (cardRef.current) {
                    onExportarExcel(cardRef.current.innerHTML, `Chofer_${nom.replace(/\s+/g, '_')}_${fechaDesde}`);
                  }
                }}
              >
                <i className="fa-solid fa-file-excel"></i> Exportar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onCapturar(cardRef.current, `Chofer_${nom.replace(/\s+/g, '_')}_${fechaDesde}`)}
                style={{
                  background: 'linear-gradient(135deg, #0284c7, #2563eb)',
                  border: 'none',
                  color: '#ffffff',
                  fontWeight: 700,
                  padding: '6px 14px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className="fa-solid fa-camera"></i> Capturar Imagen
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

// --- 5. RENDER REPORTE BANCOS (1:1 V2_3_11_26) ---
const RenderReporteBancos: React.FC<{
  data: any[];
  fechaDesde: string;
  fechaHasta: string;
  tasaBcv: number;
  pagosMarcados: Record<number, boolean>;
  onTogglePago: (fincaId: number, isChecked: boolean, fInfo: any) => void;
  onVerRecibo: (rec: any) => void;
  onCapturar: (el: HTMLElement | null, titulo: string) => void;
  onExportarExcel: (html: string, nombre: string) => void;
}> = ({ data, fechaDesde, fechaHasta, tasaBcv, pagosMarcados, onTogglePago, onVerRecibo, onCapturar, onExportarExcel }) => {
  const fincas = Array.isArray(data) ? data : [];

  // Agrupar por Banco
  const bancosMap = useMemo(() => {
    const map = new Map<string, any[]>();
    fincas.forEach((item) => {
      const b = item.bancoNombre || item.BancoNombre || 'SIN BANCO ASIGNADO';
      const arr = map.get(b) || [];
      arr.push(item);
      map.set(b, arr);
    });
    return map;
  }, [fincas]);

  if (fincas.length === 0) {
    return (
      <div style={{ textAlign: 'center', padding: '40px', background: '#ffffff', borderRadius: '12px', border: '1px dashed #cbd5e1', color: '#64748b' }}>
        No se encontraron registros de dispersión bancaria para el período seleccionado.
      </div>
    );
  }

  let grandTotalLitros = 0;
  let grandTotalUSD = 0;
  let grandTotalAdelUSD = 0;
  let grandTotalNetoBs = 0;

  return (
    <div>
      {Array.from(bancosMap.entries()).map(([bancoNombre, items], bIdx) => {
        const bancoCardRef = React.createRef<HTMLDivElement>();

        let subLitros = 0;
        let subUSD = 0;
        let subAdelUSD = 0;
        let subNetoBs = 0;

        items.forEach((f) => {
          const lts = Number(f.totalLitros || 0);
          const usd = Number(f.totalUSD || 0);
          const adel = Number(f.totalAdelantosUSD || 0);
          const neto = Number(f.totalNetoBs || f.totalBs || 0);

          subLitros += lts;
          subUSD += usd;
          subAdelUSD += adel;
          subNetoBs += neto;

          grandTotalLitros += lts;
          grandTotalUSD += usd;
          grandTotalAdelUSD += adel;
          grandTotalNetoBs += neto;
        });

        const pagadosCount = items.filter((f) => pagosMarcados[f.fincaId || f.id] ?? (f.esPagado || f.pagado)).length;

        return (
          <div
            key={bIdx}
            ref={bancoCardRef}
            className="content-card"
            style={{
              background: '#ffffff',
              borderRadius: '12px',
              border: '1px solid #cbd5e1',
              padding: '16px 20px',
              marginBottom: '24px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
            }}
          >
            {/* Cabecera del Banco */}
            <div
              style={{
                background: 'linear-gradient(135deg, #0284c7, #0369a1)',
                color: '#ffffff',
                padding: '12px 18px',
                borderRadius: '8px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '10px',
                marginBottom: '14px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <i className="fa-solid fa-building-columns" style={{ fontSize: '16px' }}></i>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#ffffff' }}>
                  BANCO: {bancoNombre.toUpperCase()}
                </h3>
                <span
                  style={{
                    background: pagadosCount === items.length ? '#10b981' : 'rgba(255,255,255,0.2)',
                    color: '#ffffff',
                    fontSize: '11px',
                    fontWeight: 800,
                    padding: '3px 8px',
                    borderRadius: '6px',
                  }}
                >
                  {pagadosCount} de {items.length} Pagados
                </span>
              </div>

              <div className="no-capture" style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-success"
                  onClick={() => {
                    if (bancoCardRef.current) {
                      onExportarExcel(bancoCardRef.current.innerHTML, `Banco_${bancoNombre}_${fechaDesde}`);
                    }
                  }}
                  style={{ background: '#10b981', border: 'none', fontWeight: 800, color: '#fff', padding: '4px 10px', borderRadius: '5px' }}
                >
                  <i className="fa-solid fa-file-excel"></i> Exportar Banco
                </button>
              </div>
            </div>

            {/* Tabla Bancaria */}
            <div style={{ overflowX: 'auto' }}>
              <table className="table-reporte-demarcada" style={{ fontSize: '12px' }}>
                <thead>
                  <tr>
                    <th>FINCA</th>
                    <th>PROPIETARIO</th>
                    <th>C.I. / RIF</th>
                    <th>N° DE CUENTA</th>
                    <th>LITROS</th>
                    <th>PRECIO ($)</th>
                    <th>TOTAL ($)</th>
                    <th>ADEL. ($)</th>
                    <th>NETO (BS)</th>
                    <th className="no-capture">¿PAGADO?</th>
                    <th className="no-capture">RECIBO</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((f: any, idx: number) => {
                    const fId = f.fincaId || f.id;
                    const estaPagado = pagosMarcados[fId] ?? (f.esPagado || f.pagado);

                    return (
                      <tr key={idx} style={{ background: estaPagado ? '#f0fdf4' : '' }}>
                        <td className="text-left" style={{ fontWeight: 800, textDecoration: estaPagado ? 'line-through' : 'none' }}>
                          {f.fincaNombre || f.nombre}
                        </td>
                        <td className="text-left">{f.propietario || '-'}</td>
                        <td style={{ fontFamily: 'monospace' }}>{f.cedulaRIF || f.cedula || '-'}</td>
                        <td style={{ fontFamily: 'monospace', color: '#1d4ed8', fontWeight: 700 }}>
                          {f.numeroCuenta || '-'}
                        </td>
                        <td style={{ fontWeight: 800 }}>{formatearNumero(f.totalLitros)}</td>
                        <td>${formatearNumero(f.precioLitroUSD || 0, 4)}</td>
                        <td style={{ color: '#047857', fontWeight: 800 }}>${formatearNumero(f.totalUSD, 2)}</td>
                        <td style={{ color: '#e11d48' }}>
                          {Number(f.totalAdelantosUSD || 0) > 0 ? `-$${formatearNumero(f.totalAdelantosUSD, 2)}` : '-'}
                        </td>
                        <td style={{ color: '#b45309', fontWeight: 900 }}>
                          Bs. {formatearNumero(f.totalNetoBs || f.totalBs, 2)}
                        </td>
                        <td className="no-capture">
                          <input
                            type="checkbox"
                            checked={Boolean(estaPagado)}
                            onChange={(e) => onTogglePago(fId, e.target.checked, f)}
                            style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                          />
                        </td>
                        <td className="no-capture">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            onClick={() => onVerRecibo(f)}
                            style={{
                              fontSize: '11px',
                              padding: '2px 8px',
                              fontWeight: 700,
                              borderColor: estaPagado ? '#86efac' : '#cbd5e1',
                              color: estaPagado ? '#16a34a' : '#64748b',
                            }}
                          >
                            <i className="fa-solid fa-receipt"></i> Recibo
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4}>SUBTOTAL {bancoNombre.toUpperCase()}</td>
                    <td>{formatearNumero(subLitros)}</td>
                    <td>&nbsp;</td>
                    <td>${formatearNumero(subUSD, 2)}</td>
                    <td>{subAdelUSD > 0 ? `-$${formatearNumero(subAdelUSD, 2)}` : '-'}</td>
                    <td>Bs. {formatearNumero(subNetoBs, 2)}</td>
                    <td colSpan={2} className="no-capture">&nbsp;</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        );
      })}

      {/* GRAN TOTAL NÓMINA GENERAL */}
      <div
        style={{
          background: 'linear-gradient(135deg, #065f46, #047857)',
          color: '#ffffff',
          borderRadius: '12px',
          padding: '18px 24px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '14px',
          boxShadow: '0 4px 14px rgba(4,120,87,0.35)',
        }}
      >
        <div style={{ fontSize: '15px', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
          <i className="fa-solid fa-calculator" style={{ marginRight: '8px' }}></i> GRAN TOTAL NÓMINA GENERAL
        </div>
        <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div>
            <span style={{ fontSize: '11px', color: '#a7f3d0', display: 'block' }}>LITROS TOTALES</span>
            <strong style={{ fontSize: '16px' }}>{formatearNumero(grandTotalLitros)} Lts</strong>
          </div>
          <div>
            <span style={{ fontSize: '11px', color: '#a7f3d0', display: 'block' }}>TOTAL BRUTO USD</span>
            <strong style={{ fontSize: '16px' }}>${formatearNumero(grandTotalUSD, 2)}</strong>
          </div>
          <div>
            <span style={{ fontSize: '11px', color: '#a7f3d0', display: 'block' }}>TOTAL ADELANTOS</span>
            <strong style={{ fontSize: '16px', color: '#fca5a5' }}>
              {grandTotalAdelUSD > 0 ? `-$${formatearNumero(grandTotalAdelUSD, 2)}` : '$0.00'}
            </strong>
          </div>
          <div>
            <span style={{ fontSize: '11px', color: '#a7f3d0', display: 'block' }}>GRAN TOTAL NETO BS</span>
            <strong style={{ fontSize: '18px', color: '#fef08a' }}>Bs. {formatearNumero(grandTotalNetoBs, 2)}</strong>
          </div>
        </div>
      </div>
    </div>
  );
};

// --- 6. RENDER REPORTE RELACIÓN DE COMPAÑÍAS (1:1 V2_3_11_26) ---
const RenderReporteRelacionCompanias: React.FC<{
  data: any[];
  fechaDesde: string;
  fechaHasta: string;
  tasaBcv: number;
  filtroServicio: 'TODOS' | 'TRANSPORTE' | 'RUTA';
  onCambiarFiltroServicio: (t: 'TODOS' | 'TRANSPORTE' | 'RUTA') => void;
  onAbrirHistorialPrecios: () => void;
  onAjustarPrecios: (comp: any) => void;
  onVerDetalleEntregas: (comp: any) => void;
  onCapturar: (el: HTMLElement | null, titulo: string) => void;
  onExportarExcel: (html: string, nombre: string) => void;
}> = ({
  data,
  fechaDesde,
  fechaHasta,
  tasaBcv,
  filtroServicio,
  onCambiarFiltroServicio,
  onAbrirHistorialPrecios,
  onAjustarPrecios,
  onVerDetalleEntregas,
}) => {
  const hasBufala = useAuthStore((state) => state.hasTenantModule('MOD_LECHE_BUFALA'));
  const companias = Array.isArray(data) ? data : [];

  const filtradas = useMemo(() => {
    if (filtroServicio === 'TRANSPORTE') {
      return companias.filter((c) => String(c.tipoServicio || '').toUpperCase().includes('TRANSP'));
    }
    if (filtroServicio === 'RUTA') {
      return companias.filter((c) => !String(c.tipoServicio || '').toUpperCase().includes('TRANSP'));
    }
    return companias;
  }, [companias, filtroServicio]);

  return (
    <div className="content-card" style={{ background: '#ffffff', borderRadius: '12px', padding: '20px', border: '1px solid #cbd5e1' }}>
      {/* Banner Superior con Acceso a Historial de Precios */}
      <div
        style={{
          background: 'linear-gradient(135deg, #1e1b4b, #312e81)',
          color: '#ffffff',
          padding: '12px 18px',
          borderRadius: '8px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          marginBottom: '16px',
        }}
      >
        <div style={{ fontSize: '14.5px', fontWeight: 800 }}>
          <i className="fa-solid fa-building-wheat" style={{ color: '#d8b4fe', marginRight: '8px' }}></i>
          RELACIÓN DE PAGOS DE COMPAÑÍAS / PLANTAS
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onClick={onAbrirHistorialPrecios}
          style={{
            background: 'rgba(255,255,255,0.15)',
            border: '1px solid rgba(255,255,255,0.3)',
            color: '#ffffff',
            fontWeight: 800,
            fontSize: '11.5px',
            padding: '4px 12px',
            borderRadius: '6px',
          }}
        >
          <i className="fa-solid fa-clock-rotate-left"></i> Ver Historial de Precios (Log)
        </button>
      </div>

      {/* Pestañas de Filtro Rápido: TODOS | TRANSPORTE | RUTA */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '14px', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => onCambiarFiltroServicio('TODOS')}
          style={{
            padding: '6px 14px',
            borderRadius: '20px',
            fontSize: '12px',
            fontWeight: 800,
            cursor: 'pointer',
            border: filtroServicio === 'TODOS' ? '1.5px solid #0f172a' : '1px solid #cbd5e1',
            background: filtroServicio === 'TODOS' ? '#0f172a' : '#ffffff',
            color: filtroServicio === 'TODOS' ? '#ffffff' : '#475569',
          }}
        >
          Todos los Servicios
        </button>
        <button
          type="button"
          onClick={() => onCambiarFiltroServicio('TRANSPORTE')}
          style={{
            padding: '6px 14px',
            borderRadius: '20px',
            fontSize: '12px',
            fontWeight: 800,
            cursor: 'pointer',
            border: filtroServicio === 'TRANSPORTE' ? '1.5px solid #7e22ce' : '1px solid #cbd5e1',
            background: filtroServicio === 'TRANSPORTE' ? '#7e22ce' : '#ffffff',
            color: filtroServicio === 'TRANSPORTE' ? '#ffffff' : '#7e22ce',
          }}
        >
          Servicio de Transporte (Fletes)
        </button>
        <button
          type="button"
          onClick={() => onCambiarFiltroServicio('RUTA')}
          style={{
            padding: '6px 14px',
            borderRadius: '20px',
            fontSize: '12px',
            fontWeight: 800,
            cursor: 'pointer',
            border: filtroServicio === 'RUTA' ? '1.5px solid #059669' : '1px solid #cbd5e1',
            background: filtroServicio === 'RUTA' ? '#059669' : '#ffffff',
            color: filtroServicio === 'RUTA' ? '#ffffff' : '#059669',
          }}
        >
          Servicio de Ruta (Venta Leche Propia)
        </button>
      </div>

      {/* Tabla Completa de Compañías */}
      <div style={{ overflowX: 'auto' }}>
        <table className="table-reporte-demarcada" style={{ fontSize: '12px' }}>
          <thead>
            <tr>
              <th>COMPAÑÍA / PLANTA</th>
              <th>ENCARGADO</th>
              <th>LITROS</th>
              <th>PRECIOS PACTADOS ($/L)</th>
              <th>DESGLOSE</th>
              <th>TOTAL BRUTO ($)</th>
              <th>TOTAL BRUTO (BS)</th>
              <th>ABONOS / DED.</th>
              <th>NETO (BS)</th>
              <th>NETO ($)</th>
              <th className="no-capture">ACCIONES</th>
            </tr>
          </thead>
          <tbody>
            {filtradas.length === 0 ? (
              <tr>
                <td colSpan={11} style={{ padding: '24px', color: '#94a3b8' }}>
                  Sin entregas registradas en este período.
                </td>
              </tr>
            ) : (
              filtradas.map((c: any, idx: number) => {
                const nom = c.companiaNombre || c.nombre;
                const enc = c.encargado || '-';
                const lts = Number(c.totalLitros || 0);
                const pVaca = Number(c.precioLitroUSD || 0);
                const pBuf = Number(c.precioBufalaLitroUSD || pVaca);
                const pAcid = Number(c.precioAcidaLitroUSD || 0);
                const bUSD = Number(c.totalUSD || 0);
                const bBs = Number(c.totalBrutoBs || bUSD * tasaBcv);
                const abUSD = Number(c.totalAbonosUSD || 0);
                const abBs = Number(c.totalAbonosBs || 0);
                const nBs = Number(c.totalNetoBs || bBs - abBs);
                const nUSD = Number(c.totalNetoUSD || bUSD - abUSD);
                const entregasCount = (c.entregasDetalle || []).length;

                return (
                  <tr key={idx}>
                    <td className="text-left" style={{ fontWeight: 800 }}>
                      {nom}
                    </td>
                    <td className="text-left">{enc}</td>
                    <td style={{ fontWeight: 800, color: '#047857' }}>{formatearNumero(lts)} L</td>
                    <td>
                      <div style={{ display: 'inline-flex', flexDirection: 'column', gap: '2px', alignItems: 'center' }}>
                        <div style={{ fontSize: '11px', fontWeight: 700 }}>
                          <span style={{ color: '#16a34a' }}>V: ${pVaca.toFixed(4)}</span>
                          {hasBufala && (
                            <>
                              {' '}| <span style={{ color: '#7e22ce' }}>B: ${pBuf.toFixed(4)}</span>
                            </>
                          )}
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm no-capture"
                          onClick={() => onAjustarPrecios(c)}
                          style={{
                            fontSize: '10.5px',
                            fontWeight: 800,
                            padding: '1px 6px',
                            borderRadius: '4px',
                            background: '#eff6ff',
                            color: '#2563eb',
                            border: '1px solid #bfdbfe',
                          }}
                        >
                          Ajustar
                        </button>
                      </div>
                    </td>
                    <td className="text-left" style={{ fontSize: '11.5px' }}>
                      {lts > 0 ? `${formatearNumero(lts)} L` : '-'}
                    </td>
                    <td style={{ fontWeight: 800 }}>${formatearNumero(bUSD, 2)}</td>
                    <td>Bs. {formatearNumero(bBs, 2)}</td>
                    <td style={{ color: '#e11d48', fontWeight: 700 }}>
                      {abUSD > 0 ? `-$${formatearNumero(abUSD, 2)} ` : ''}
                      {abBs > 0 ? `-Bs.${formatearNumero(abBs, 2)}` : abUSD <= 0 ? '-' : ''}
                    </td>
                    <td style={{ color: '#047857', fontWeight: 900 }}>Bs. {formatearNumero(nBs, 2)}</td>
                    <td style={{ color: '#0284c7', fontWeight: 900 }}>${formatearNumero(nUSD, 2)}</td>
                    <td className="no-capture">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => onVerDetalleEntregas(c)}
                        style={{ fontSize: '11px', padding: '3px 8px', fontWeight: 700, borderRadius: '5px' }}
                      >
                        <i className="fa-solid fa-list-check"></i> {entregasCount} Entregas
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// --- 7. RENDER REPORTE RELACIÓN CHOFER (1:1 V2_3_11_26) ---
const RenderReporteRelacionChoferes: React.FC<{
  data: any[];
  fechaDesde: string;
  fechaHasta: string;
  filtroTermino: string;
  onCambiarFiltroTermino: (val: string) => void;
  onCapturar: (el: HTMLElement | null, titulo: string) => void;
  onExportarExcel: (html: string, nombre: string) => void;
}> = ({ data, fechaDesde, fechaHasta, filtroTermino, onCambiarFiltroTermino, onCapturar, onExportarExcel }) => {
  const lista = Array.isArray(data) ? data : [];
  const containerRef = useRef<HTMLDivElement>(null);
  const [vistaSeccion, setVistaSeccion] = useState<'MERMA_FECHAS' | 'FINCAS' | 'TODO'>('MERMA_FECHAS');
  const [agruparPorFecha, setAgruparPorFecha] = useState<boolean>(true);

  const formatearBalanceLitros = (mermaPositiva: number) => {
    // mermaPositiva = LitrosRuta - LitrosQuesera (> 0 significa Merma/Pérdida, < 0 significa Sobrante)
    if (mermaPositiva > 0) return `-${formatearNumero(mermaPositiva)} L`;
    if (mermaPositiva < 0) return `+${formatearNumero(Math.abs(mermaPositiva))} L`;
    return '0 L';
  };

  // Filtrado en vivo reactivo (soporta chofer, destino, fecha y fincas)
  const datosFiltrados = useMemo(() => {
    const termClean = (filtroTermino || '').trim().toLowerCase();
    if (!termClean) return lista;

    return lista
      .map((r: any) => {
        const chName = (r.chofer || '').toLowerCase();
        const fincas = r.detalleFincas || r.DetalleFincas || [];
        const diario = r.detalleDiario || r.DetalleDiario || [];

        const fincasCoincidentes = fincas.filter((f: any) => {
          const fNom = (f.fincaNombre || f.FincaNombre || '').toLowerCase();
          const fProp = (f.propietario || f.Propietario || '').toLowerCase();
          const fTipo = (f.tipoLeche || f.TipoLeche || '').toLowerCase();
          const fObs = (f.observacion || f.Observacion || '').toLowerCase();
          const fFec = formatearFechaLocal(f.fecha || f.Fecha).toLowerCase();
          return fNom.includes(termClean) || fProp.includes(termClean) || fTipo.includes(termClean) || fObs.includes(termClean) || fFec.includes(termClean);
        });

        const diarioCoincidente = diario.filter((d: any) => {
          const dFec = formatearFechaLocal(d.fecha || d.Fecha).toLowerCase();
          const dDest = String(d.destino || d.Destino || '').toLowerCase();
          const dObs = String(d.observacion || d.Observacion || '').toLowerCase();
          const dTkt = String(d.ticketId || d.TicketId || '');
          return dFec.includes(termClean) || dDest.includes(termClean) || dObs.includes(termClean) || dTkt.includes(termClean);
        });

        if (chName.includes(termClean)) {
          return r;
        }
        if (fincasCoincidentes.length > 0 || diarioCoincidente.length > 0) {
          return {
            ...r,
            detalleFincas: fincasCoincidentes.length > 0 ? fincasCoincidentes : fincas,
            DetalleFincas: fincasCoincidentes.length > 0 ? fincasCoincidentes : fincas,
            detalleDiario: diarioCoincidente.length > 0 ? diarioCoincidente : diario,
            DetalleDiario: diarioCoincidente.length > 0 ? diarioCoincidente : diario,
          };
        }
        return null;
      })
      .filter(Boolean);
  }, [lista, filtroTermino]);

  // Cálculos globales consolidados del rango de fechas seleccionado
  const resumenGlobal = useMemo(() => {
    let sumLitrosRuta = 0;
    let sumLitrosQuesera = 0;
    let sumDiferencias = 0;
    let sumMermaBruta = 0;
    let sumSobrante = 0;
    let sumConfirmados = 0;
    let sumPendientes = 0;

    datosFiltrados.forEach((r: any) => {
      const lRuta = Number(r.litrosRuta || 0);
      const lQuesera = Number(r.litrosQuesera || 0);
      const diff = Number(r.diferencias != null ? r.diferencias : (lRuta - lQuesera));
      const diario = r.detalleDiario || r.DetalleDiario || [];
      const mBruta = r.mermaBrutaLitros != null
        ? Number(r.mermaBrutaLitros)
        : diario.reduce((acc: number, d: any) => {
            const conf = d.confirmado !== false;
            const m = conf ? (Number(d.litrosRuta || 0) - Number(d.litrosQuesera || 0)) : 0;
            return acc + (m > 0 ? m : 0);
          }, 0);
      const sob = r.sobranteLitros != null
        ? Number(r.sobranteLitros)
        : diario.reduce((acc: number, d: any) => {
            const conf = d.confirmado !== false;
            const m = conf ? (Number(d.litrosRuta || 0) - Number(d.litrosQuesera || 0)) : 0;
            return acc + (m < 0 ? Math.abs(m) : 0);
          }, 0);
      const confCount = r.ticketsConfirmados != null
        ? Number(r.ticketsConfirmados)
        : diario.filter((d: any) => d.confirmado !== false).length;
      const pendCount = r.ticketsPendientes != null
        ? Number(r.ticketsPendientes)
        : diario.filter((d: any) => d.confirmado === false).length;

      sumLitrosRuta += lRuta;
      sumLitrosQuesera += lQuesera;
      sumDiferencias += diff;
      sumMermaBruta += mBruta;
      sumSobrante += sob;
      sumConfirmados += confCount;
      sumPendientes += pendCount;
    });

    const pctTotalMerma = sumLitrosRuta > 0 ? ((Math.abs(sumDiferencias) / sumLitrosRuta) * 100).toFixed(2) : '0.00';
    return {
      sumLitrosRuta,
      sumLitrosQuesera,
      sumDiferencias,
      sumMermaBruta,
      sumSobrante,
      sumConfirmados,
      sumPendientes,
      pctTotalMerma,
    };
  }, [datosFiltrados]);

  if (lista.length === 0) {
    return (
      <div className="tzl-rc-root" style={{ textAlign: 'center', padding: '44px 20px', background: 'var(--rc-surface)', borderRadius: '16px', border: '1.5px dashed var(--rc-border-strong)' }}>
        <i className="fa-solid fa-truck-ramp-box" style={{ fontSize: '38px', marginBottom: '12px', display: 'block', color: 'var(--rc-muted)' }}></i>
        <div style={{ fontWeight: 800, fontSize: '16px', color: 'var(--rc-text)' }}>No se encontraron viajes o recolecciones</div>
        <div style={{ fontSize: '13px', color: 'var(--rc-muted)', marginTop: '4px' }}>
          En el rango seleccionado ({formatearFechaLocal(fechaDesde)} al {formatearFechaLocal(fechaHasta)}).
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="tzl-rc-root">
      {/* BUSCADOR EN VIVO */}
      <div className="tzl-rc-searchbar no-capture">
        <i className="fa-solid fa-magnifying-glass" style={{ color: '#2563eb', fontSize: '15px' }}></i>
        <input
          type="text"
          value={filtroTermino}
          onChange={(e) => onCambiarFiltroTermino(e.target.value)}
          placeholder="Filtrar en vivo por Conductor, Fecha, Ticket, Destino o Finca..."
          autoComplete="off"
        />
        {filtroTermino && (
          <button
            type="button"
            onClick={() => onCambiarFiltroTermino('')}
            title="Limpiar filtro"
            style={{ background: 'none', border: 'none', color: 'var(--rc-muted)', cursor: 'pointer', fontSize: '14px', padding: '4px' }}
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        )}
      </div>

      {/* KPI RESUMEN DEL PERÍODO SELECCIONADO */}
      <div className="tzl-rc-kpis">
        <div className="tzl-rc-kpi">
          <div className="tzl-rc-kpi-label">Recogido en Fincas</div>
          <div className="tzl-rc-kpi-val">{formatearNumero(resumenGlobal.sumLitrosRuta)} L</div>
          <div className="tzl-rc-kpi-sub">Viajes confirmados</div>
        </div>
        <div className="tzl-rc-kpi">
          <div className="tzl-rc-kpi-label">Entregado Destino</div>
          <div className="tzl-rc-kpi-val" style={{ color: '#2563eb' }}>{formatearNumero(resumenGlobal.sumLitrosQuesera)} L</div>
          <div className="tzl-rc-kpi-sub">Receptoría / Compañías</div>
        </div>
        <div className="tzl-rc-kpi" style={{ borderColor: resumenGlobal.sumDiferencias > 0 ? 'rgba(239, 68, 68, 0.4)' : resumenGlobal.sumDiferencias < 0 ? 'rgba(16, 185, 129, 0.4)' : undefined }}>
          <div className="tzl-rc-kpi-label">
            {resumenGlobal.sumDiferencias > 0 ? 'Total Merma del Período' : resumenGlobal.sumDiferencias < 0 ? 'Sobrante Neto del Período' : 'Balance del Período'}
          </div>
          <div
            className="tzl-rc-kpi-val"
            style={{ color: resumenGlobal.sumDiferencias > 0 ? '#dc2626' : resumenGlobal.sumDiferencias < 0 ? '#059669' : 'var(--rc-muted)' }}
          >
            {formatearBalanceLitros(resumenGlobal.sumDiferencias)}
          </div>
          <div className="tzl-rc-kpi-sub">
            {resumenGlobal.sumMermaBruta > 0 || resumenGlobal.sumSobrante > 0
              ? `Pérdida: -${formatearNumero(resumenGlobal.sumMermaBruta)} L · Sobrante: +${formatearNumero(resumenGlobal.sumSobrante)} L`
              : 'Cuadre exacto en el período'}
          </div>
        </div>
        <div className="tzl-rc-kpi">
          <div className="tzl-rc-kpi-label">% Merma Ponderado</div>
          <div
            className="tzl-rc-kpi-val"
            style={{ color: resumenGlobal.sumDiferencias > 0 && parseFloat(resumenGlobal.pctTotalMerma) > 1.0 ? '#dc2626' : '#059669' }}
          >
            {resumenGlobal.pctTotalMerma}%
          </div>
          <div className="tzl-rc-kpi-sub">
            {resumenGlobal.sumDiferencias > 0 && parseFloat(resumenGlobal.pctTotalMerma) > 1.0 ? 'Por encima de 1.0%' : 'Dentro de tolerancia'}
          </div>
        </div>
        <div className="tzl-rc-kpi">
          <div className="tzl-rc-kpi-label">Viajes del Período</div>
          <div className="tzl-rc-kpi-val">{resumenGlobal.sumConfirmados}</div>
          <div className="tzl-rc-kpi-sub">
            {resumenGlobal.sumPendientes > 0
              ? `${resumenGlobal.sumPendientes} pendiente(s) sin cerrar`
              : `${datosFiltrados.length} ${datosFiltrados.length === 1 ? 'conductor' : 'conductores'}`}
          </div>
        </div>
      </div>

      {/* HEADER DE SECCIÓN + CONTROLES DE VISTA */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ fontSize: '15px', fontWeight: 900, color: 'var(--rc-text)', textTransform: 'uppercase', letterSpacing: '0.02em' }}>
            <i className="fa-solid fa-truck-moving" style={{ color: '#2563eb', marginRight: '6px' }}></i>
            RELACIÓN DE MERMAS POR CHOFER
          </div>
          <span style={{ fontSize: '12px', color: 'var(--rc-text-sec)', fontWeight: 700, background: 'var(--rc-surface)', border: '1px solid var(--rc-border)', padding: '4px 10px', borderRadius: '999px' }}>
            <i className="fa-regular fa-calendar-check" style={{ marginRight: '5px', color: '#2563eb' }}></i>
            {formatearFechaLocal(fechaDesde)} al {formatearFechaLocal(fechaHasta)}
          </span>
        </div>

        <div className="no-capture" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div className="tzl-rc-tabs" role="tablist" aria-label="Secciones del reporte">
            <button
              type="button"
              role="tab"
              aria-selected={vistaSeccion === 'MERMA_FECHAS'}
              className={`tzl-rc-tab ${vistaSeccion === 'MERMA_FECHAS' ? 'is-active' : ''}`}
              onClick={() => setVistaSeccion('MERMA_FECHAS')}
            >
              <i className="fa-regular fa-calendar-days"></i> Merma por Fecha
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={vistaSeccion === 'FINCAS'}
              className={`tzl-rc-tab ${vistaSeccion === 'FINCAS' ? 'is-active' : ''}`}
              onClick={() => setVistaSeccion('FINCAS')}
            >
              <i className="fa-solid fa-cow"></i> Fincas
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={vistaSeccion === 'TODO'}
              className={`tzl-rc-tab ${vistaSeccion === 'TODO' ? 'is-active' : ''}`}
              onClick={() => setVistaSeccion('TODO')}
            >
              <i className="fa-solid fa-layer-group"></i> Todo
            </button>
          </div>

          {vistaSeccion !== 'FINCAS' && (
            <div className="tzl-rc-tabs">
              <button
                type="button"
                className={`tzl-rc-tab ${agruparPorFecha ? 'is-active' : ''}`}
                onClick={() => setAgruparPorFecha(true)}
                title="Sumar todos los viajes de una misma fecha en una fila"
              >
                Por Fecha
              </button>
              <button
                type="button"
                className={`tzl-rc-tab ${!agruparPorFecha ? 'is-active' : ''}`}
                onClick={() => setAgruparPorFecha(false)}
                title="Mostrar cada ticket individualmente"
              >
                Por Ticket
              </button>
            </div>
          )}
        </div>
      </div>

      {/* TABLA COMPARATIVA CONSOLIDADA CUANDO HAY 2 O MÁS CHOFERES */}
      {datosFiltrados.length > 1 && (
        <div className="tzl-rc-card" style={{ marginBottom: '20px' }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--rc-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <strong style={{ fontSize: '13px', textTransform: 'uppercase', letterSpacing: '0.03em', color: 'var(--rc-text)' }}>
              <i className="fa-solid fa-ranking-star" style={{ color: '#f59e0b', marginRight: '7px' }}></i>
              Resumen Comparativo de Mermas ({formatearFechaLocal(fechaDesde)} al {formatearFechaLocal(fechaHasta)})
            </strong>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--rc-muted)' }}>
              {datosFiltrados.length} choferes
            </span>
          </div>
          <div className="table-responsive" style={{ margin: 0, border: 'none' }}>
            <table className="tzl-rc-table">
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>Conductor</th>
                  <th style={{ textAlign: 'center' }}>Viajes</th>
                  <th style={{ textAlign: 'right' }}>Litros Finca</th>
                  <th style={{ textAlign: 'right' }}>Litros Entregados</th>
                  <th style={{ textAlign: 'right' }}>Pérdida Bruta</th>
                  <th style={{ textAlign: 'right' }}>Sobrante</th>
                  <th style={{ textAlign: 'right' }}>Merma Neta</th>
                  <th style={{ textAlign: 'center' }}>% Merma</th>
                </tr>
              </thead>
              <tbody>
                {datosFiltrados.map((r: any, idx: number) => {
                  const lRuta = Number(r.litrosRuta || 0);
                  const lQuesera = Number(r.litrosQuesera || 0);
                  const diff = Number(r.diferencias != null ? r.diferencias : (lRuta - lQuesera));
                  const pct = lRuta > 0 ? ((Math.abs(diff) / lRuta) * 100).toFixed(2) : '0.00';
                  const mBruta = Number(r.mermaBrutaLitros ?? (diff > 0 ? diff : 0));
                  const sob = Number(r.sobranteLitros ?? (diff < 0 ? Math.abs(diff) : 0));
                  const conf = Number(r.ticketsConfirmados ?? (r.detalleDiario || r.DetalleDiario || []).filter((d: any) => d.confirmado !== false).length);
                  return (
                    <tr key={idx}>
                      <td style={{ fontWeight: 800 }}>{(r.chofer || 'OTROS').toUpperCase()}</td>
                      <td style={{ textAlign: 'center', fontWeight: 700 }}>{conf}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{formatearNumero(lRuta)} L</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: '#2563eb', fontVariantNumeric: 'tabular-nums' }}>{formatearNumero(lQuesera)} L</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: mBruta > 0 ? '#dc2626' : 'var(--rc-muted)', fontVariantNumeric: 'tabular-nums' }}>
                        {mBruta > 0 ? `-${formatearNumero(mBruta)} L` : '0 L'}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: sob > 0 ? '#059669' : 'var(--rc-muted)', fontVariantNumeric: 'tabular-nums' }}>
                        {sob > 0 ? `+${formatearNumero(sob)} L` : '0 L'}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 900, color: diff > 0 ? '#dc2626' : diff < 0 ? '#059669' : 'var(--rc-muted)', fontVariantNumeric: 'tabular-nums' }}>
                        {formatearBalanceLitros(diff)}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: '999px',
                            fontSize: '11px',
                            fontWeight: 800,
                            background: diff > 0 && parseFloat(pct) > 1.0 ? 'rgba(239, 68, 68, 0.14)' : diff > 0 ? 'rgba(245, 158, 11, 0.14)' : 'rgba(16, 185, 129, 0.14)',
                            color: diff > 0 && parseFloat(pct) > 1.0 ? '#dc2626' : diff > 0 ? '#d97706' : '#059669',
                          }}
                        >
                          {pct}%
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>TOTAL GENERAL DEL PERÍODO</td>
                  <td style={{ textAlign: 'center' }}>{resumenGlobal.sumConfirmados}</td>
                  <td style={{ textAlign: 'right' }}>{formatearNumero(resumenGlobal.sumLitrosRuta)} L</td>
                  <td style={{ textAlign: 'right', color: '#2563eb' }}>{formatearNumero(resumenGlobal.sumLitrosQuesera)} L</td>
                  <td style={{ textAlign: 'right', color: resumenGlobal.sumMermaBruta > 0 ? '#dc2626' : 'var(--rc-muted)' }}>
                    {resumenGlobal.sumMermaBruta > 0 ? `-${formatearNumero(resumenGlobal.sumMermaBruta)} L` : '0 L'}
                  </td>
                  <td style={{ textAlign: 'right', color: resumenGlobal.sumSobrante > 0 ? '#059669' : 'var(--rc-muted)' }}>
                    {resumenGlobal.sumSobrante > 0 ? `+${formatearNumero(resumenGlobal.sumSobrante)} L` : '0 L'}
                  </td>
                  <td style={{ textAlign: 'right', color: resumenGlobal.sumDiferencias > 0 ? '#dc2626' : resumenGlobal.sumDiferencias < 0 ? '#059669' : 'var(--rc-text)' }}>
                    {formatearBalanceLitros(resumenGlobal.sumDiferencias)}
                  </td>
                  <td style={{ textAlign: 'center' }}>{resumenGlobal.pctTotalMerma}%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* TARJETAS DETALLADAS POR CHOFER */}
      {datosFiltrados.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '30px', background: 'var(--rc-surface)', borderRadius: '12px', border: '1.5px dashed var(--rc-border-strong)', color: 'var(--rc-muted)', fontSize: '13.5px', fontWeight: 600 }}>
          <i className="fa-solid fa-magnifying-glass" style={{ fontSize: '24px', marginBottom: '8px', display: 'block', color: 'var(--rc-muted)' }}></i>
          No se encontraron registros que coincidan con <strong>"{filtroTermino}"</strong>.
        </div>
      ) : (
        datosFiltrados.map((r: any, idx: number) => {
          const cardRef = React.createRef<HTMLDivElement>();
          const lRuta = Number(r.litrosRuta || 0);
          const lQuesera = Number(r.litrosQuesera || 0);
          const diff = Number(r.diferencias != null ? r.diferencias : (lRuta - lQuesera));
          const pctMerma = lRuta > 0 ? ((Math.abs(diff) / lRuta) * 100).toFixed(2) : '0.00';
          const fincas = r.detalleFincas || r.DetalleFincas || [];
          const diarioRaw: any[] = r.detalleDiario || r.DetalleDiario || [];
          const choferName = (r.chofer || 'OTROS').toUpperCase();
          const mBrutaCh = Number(r.mermaBrutaLitros ?? (diff > 0 ? diff : 0));
          const sobCh = Number(r.sobranteLitros ?? (diff < 0 ? Math.abs(diff) : 0));
          const confCh = Number(r.ticketsConfirmados ?? diarioRaw.filter((d) => d.confirmado !== false).length);
          const pendCh = Number(r.ticketsPendientes ?? diarioRaw.filter((d) => d.confirmado === false).length);

          let badgeBg = 'rgba(16, 185, 129, 0.18)';
          let badgeColor = '#6ee7b7';
          let badgeBorder = 'rgba(52, 211, 153, 0.42)';
          let statusLabel = diff < 0 ? 'Sobrante' : 'Cuadrado';
          let statusIcon = <i className="fa-solid fa-circle-check" style={{ color: '#34d399' }}></i>;

          if (diff > 0 && parseFloat(pctMerma) > 1.0) {
            badgeBg = 'rgba(239, 68, 68, 0.22)';
            badgeColor = '#fca5a5';
            badgeBorder = 'rgba(248, 113, 113, 0.45)';
            statusLabel = 'Merma Alta';
            statusIcon = <i className="fa-solid fa-triangle-exclamation" style={{ color: '#f87171' }}></i>;
          } else if (diff > 0 && parseFloat(pctMerma) > 0.0) {
            badgeBg = 'rgba(245, 158, 11, 0.2)';
            badgeColor = '#fcd34d';
            badgeBorder = 'rgba(251, 191, 36, 0.42)';
            statusLabel = 'Merma Leve';
            statusIcon = <i className="fa-solid fa-circle-exclamation" style={{ color: '#fbbf24' }}></i>;
          }

          // Agrupación por Fecha si agruparPorFecha está activo
          const filasMermaFecha = (() => {
            if (!agruparPorFecha) {
              return diarioRaw.map((d) => {
                const confirmado = d.confirmado !== false;
                const parcial = Boolean(d.parcial);
                const tieneCalculo = confirmado || parcial;
                const lr = Number(d.litrosRuta || d.LitrosRuta || 0);
                const lq = Number(d.litrosQuesera || d.LitrosQuesera || 0);
                const sinConf = Number(d.litrosSinConfirmar || d.LitrosSinConfirmar || 0);
                const merma = tieneCalculo ? (lr - lq) : 0;
                const pct = tieneCalculo && lr > 0 ? ((Math.abs(merma) / lr) * 100).toFixed(2) : '0.00';
                return {
                  key: String(d.ticketId || d.TicketId || `${d.fecha}-${lr}`),
                  fecha: d.fecha || d.Fecha || '',
                  ticketsLabel: d.ticketId || d.TicketId ? `#${d.ticketId || d.TicketId}` : '—',
                  destino: d.destino || d.Destino || 'Receptoría',
                  litrosRuta: lr,
                  litrosQuesera: lq,
                  litrosSinConfirmar: sinConf,
                  merma,
                  pct,
                  confirmado,
                  parcial,
                  estado: d.estado || d.Estado || (confirmado ? 'FINALIZADO' : parcial ? 'PARCIAL' : 'SIN CONFIRMAR'),
                  pendientesEnFecha: confirmado ? 0 : 1,
                };
              });
            }

            const mapFecha = new Map<
              string,
              {
                fecha: string;
                tickets: string[];
                destinos: Set<string>;
                litrosRutaConf: number;
                litrosQueseraConf: number;
                litrosPendientes: number;
                litrosSinConfirmarTotal: number;
                confirmadosCount: number;
                parcialesCount: number;
                pendientesCount: number;
              }
            >();

            diarioRaw.forEach((d) => {
              const fKey = String(d.fecha || d.Fecha || '').slice(0, 10);
              if (!mapFecha.has(fKey)) {
                mapFecha.set(fKey, {
                  fecha: fKey,
                  tickets: [],
                  destinos: new Set<string>(),
                  litrosRutaConf: 0,
                  litrosQueseraConf: 0,
                  litrosPendientes: 0,
                  litrosSinConfirmarTotal: 0,
                  confirmadosCount: 0,
                  parcialesCount: 0,
                  pendientesCount: 0,
                });
              }
              const entry = mapFecha.get(fKey)!;
              const tkt = d.ticketId || d.TicketId;
              if (tkt) entry.tickets.push(`#${tkt}`);
              const dest = String(d.destino || d.Destino || 'Receptoría').trim();
              if (dest) entry.destinos.add(dest);

              const confirmado = d.confirmado !== false;
              const parcial = Boolean(d.parcial);
              const lr = Number(d.litrosRuta || d.LitrosRuta || 0);
              const lq = Number(d.litrosQuesera || d.LitrosQuesera || 0);
              const sinConf = Number(d.litrosSinConfirmar || d.LitrosSinConfirmar || 0);
              entry.litrosSinConfirmarTotal += sinConf;

              if (confirmado || parcial) {
                entry.litrosRutaConf += lr;
                entry.litrosQueseraConf += lq;
                if (parcial) entry.parcialesCount++;
                else entry.confirmadosCount++;
              } else {
                entry.litrosPendientes += lr;
                entry.pendientesCount++;
              }
            });

            return Array.from(mapFecha.values())
              .sort((a, b) => b.fecha.localeCompare(a.fecha))
              .map((g) => {
                const tieneCalculo = g.confirmadosCount > 0 || g.parcialesCount > 0;
                const parcial = g.parcialesCount > 0 || (g.confirmadosCount > 0 && g.pendientesCount > 0);
                const totalEnvDia = g.litrosRutaConf + g.litrosPendientes;
                const totalRecDia = g.litrosQueseraConf + g.litrosPendientes;
                const merma = tieneCalculo ? (g.litrosRutaConf - g.litrosQueseraConf) : 0;
                const pct = tieneCalculo && totalEnvDia > 0 ? ((Math.abs(merma) / totalEnvDia) * 100).toFixed(2) : '0.00';
                return {
                  key: g.fecha,
                  fecha: g.fecha,
                  ticketsLabel: g.tickets.length > 0 ? g.tickets.join(', ') : '—',
                  destino: Array.from(g.destinos).join(' · ') || 'Receptoría',
                  litrosRuta: totalEnvDia,
                  litrosQuesera: totalRecDia,
                  litrosSinConfirmar: g.litrosSinConfirmarTotal,
                  merma,
                  pct,
                  confirmado: tieneCalculo && !parcial,
                  parcial,
                  estado: !tieneCalculo ? 'SIN CONFIRMAR' : parcial ? 'PARCIAL' : 'CONFIRMADO',
                  pendientesEnFecha: g.pendientesCount,
                };
              });
          })();

          return (
            <div key={idx} ref={cardRef} className="tzl-rc-card">
              {/* HEADER CHOFER CARBONO FLEET PRO */}
              <div className="tzl-rc-card-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '40px',
                      height: '40px',
                      borderRadius: '11px',
                      background: 'rgba(56, 189, 248, 0.16)',
                      border: '1px solid rgba(56, 189, 248, 0.35)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '17px',
                      color: '#7dd3fc',
                    }}
                  >
                    <i className="fa-solid fa-user-tie"></i>
                  </div>
                  <div>
                    <div style={{ fontSize: '16px', fontWeight: 900, letterSpacing: '0.01em', color: '#ffffff' }}>
                      {choferName}
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#94a3b8', fontWeight: 600 }}>
                      {confCh} {confCh === 1 ? 'viaje confirmado' : 'viajes confirmados'}
                      {pendCh > 0 ? ` · ${pendCh} pendiente(s)` : ''} · {fincas.length} fincas
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '4px 10px',
                      borderRadius: '999px',
                      fontWeight: 800,
                      fontSize: '12px',
                      background: badgeBg,
                      color: badgeColor,
                      border: `1px solid ${badgeBorder}`,
                    }}
                  >
                    {statusIcon} {statusLabel} ({pctMerma}%)
                  </span>
                  <button
                    type="button"
                    className="no-capture"
                    onClick={() => onCapturar(cardRef.current, `Relacion_Chofer_${choferName.replace(/\s+/g, '_')}_${fechaDesde}_al_${fechaHasta}`)}
                    title="Capturar imagen de este chofer"
                    style={{
                      background: 'rgba(255, 255, 255, 0.1)',
                      border: '1px solid rgba(148, 163, 184, 0.28)',
                      color: '#e2e8f0',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      padding: '5px 10px',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <i className="fa-solid fa-camera"></i> Capturar
                  </button>
                </div>
              </div>

              {/* RESUMEN EN CIFRAS DEL CHOFER */}
              <div className="tzl-rc-card-metrics">
                <div className="tzl-rc-metric-box">
                  <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--rc-muted)', textTransform: 'uppercase' }}>Litros Recogidos</div>
                  <div style={{ fontSize: '16.5px', fontWeight: 900, color: 'var(--rc-text)', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                    {formatearNumero(lRuta)} L
                  </div>
                </div>
                <div className="tzl-rc-metric-box">
                  <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--rc-muted)', textTransform: 'uppercase' }}>Litros Entregados</div>
                  <div style={{ fontSize: '16.5px', fontWeight: 900, color: '#2563eb', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                    {formatearNumero(lQuesera)} L
                  </div>
                </div>
                <div className="tzl-rc-metric-box">
                  <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--rc-muted)', textTransform: 'uppercase' }}>
                    {diff > 0 ? 'Merma Neta Período' : diff < 0 ? 'Sobrante Neto' : 'Balance Neto'}
                  </div>
                  <div style={{ fontSize: '16.5px', fontWeight: 900, color: diff > 0 ? '#dc2626' : diff < 0 ? '#059669' : 'var(--rc-muted)', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                    {formatearBalanceLitros(diff)}
                  </div>
                </div>
                <div className="tzl-rc-metric-box">
                  <div style={{ fontSize: '10px', fontWeight: 800, color: 'var(--rc-muted)', textTransform: 'uppercase' }}>Pérdida / Sobrante</div>
                  <div style={{ fontSize: '12.5px', fontWeight: 800, marginTop: '5px', fontVariantNumeric: 'tabular-nums' }}>
                    <span style={{ color: mBrutaCh > 0 ? '#dc2626' : 'var(--rc-muted)' }}>-{formatearNumero(mBrutaCh)} L</span>
                    <span style={{ color: 'var(--rc-muted)', margin: '0 6px' }}>·</span>
                    <span style={{ color: sobCh > 0 ? '#059669' : 'var(--rc-muted)' }}>+{formatearNumero(sobCh)} L</span>
                  </div>
                </div>
              </div>

              {/* SECCIÓN 1: MERMA DESGLOSADA POR FECHA / TICKET */}
              {(vistaSeccion === 'MERMA_FECHAS' || vistaSeccion === 'TODO') && (
                <div style={{ padding: '16px', borderBottom: vistaSeccion === 'TODO' ? '1px solid var(--rc-border)' : undefined }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--rc-text)', display: 'flex', alignItems: 'center', gap: '7px' }}>
                      <i className="fa-regular fa-calendar-days" style={{ color: '#2563eb' }}></i>
                      {agruparPorFecha ? 'MERMA TOTAL POR FECHA' : 'MERMA DETALLADA POR TICKET / VIAJE'}
                      <span style={{ fontSize: '11px', background: 'rgba(37, 99, 235, 0.14)', color: '#2563eb', padding: '2px 8px', borderRadius: '999px', fontWeight: 800 }}>
                        {filasMermaFecha.length} {agruparPorFecha ? (filasMermaFecha.length === 1 ? 'día' : 'días') : (filasMermaFecha.length === 1 ? 'ticket' : 'tickets')}
                      </span>
                    </div>
                    {pendCh > 0 && (
                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#d97706', background: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.35)', padding: '3px 9px', borderRadius: '999px' }}>
                        <i className="fa-regular fa-clock" style={{ marginRight: '5px' }}></i>
                        {pendCh} viaje(s) pendiente(s) excluido(s) del total de merma
                      </span>
                    )}
                  </div>

                  <div className="table-responsive" style={{ margin: 0, border: '1px solid var(--rc-border)', borderRadius: '12px', overflow: 'hidden' }}>
                    <table className="tzl-rc-table">
                      <thead>
                        <tr>
                          <th style={{ textAlign: 'center', width: '13%' }}>Fecha</th>
                          <th style={{ textAlign: 'center', width: '14%' }}>Ticket(s)</th>
                          <th style={{ textAlign: 'left', width: '21%' }}>Destino</th>
                          <th style={{ textAlign: 'right', width: '13%' }}>Enviado</th>
                          <th style={{ textAlign: 'right', width: '13%' }}>Recibido / Emp.</th>
                          <th style={{ textAlign: 'right', width: '13%' }}>Merma / Sob.</th>
                          <th style={{ textAlign: 'center', width: '13%' }}>% / Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filasMermaFecha.length === 0 ? (
                          <tr>
                            <td colSpan={7} style={{ textAlign: 'center', padding: '20px', color: 'var(--rc-muted)', fontStyle: 'italic' }}>
                              Sin viajes registrados en este rango de fechas.
                            </td>
                          </tr>
                        ) : (
                          filasMermaFecha.map((fila) => {
                            const tieneCalculo = fila.confirmado || fila.parcial;
                            const esMermaAlta = tieneCalculo && fila.merma > 0 && parseFloat(fila.pct) > 1.0;
                            const esMermaLeve = tieneCalculo && fila.merma > 0 && !esMermaAlta;
                            const esSobrante = tieneCalculo && fila.merma < 0;
                            return (
                              <tr key={fila.key}>
                                <td style={{ textAlign: 'center', fontWeight: 800, whiteSpace: 'nowrap' }}>
                                  <i className="fa-regular fa-calendar" style={{ color: '#2563eb', marginRight: '5px', fontSize: '11px' }}></i>
                                  {formatearFechaLocal(fila.fecha)}
                                </td>
                                <td style={{ textAlign: 'center', fontSize: '11.5px', fontWeight: 700, color: 'var(--rc-text-sec)' }}>
                                  {fila.ticketsLabel}
                                </td>
                                <td style={{ textAlign: 'left', fontWeight: 700, color: 'var(--rc-text-sec)' }}>
                                  {fila.destino}
                                </td>
                                <td style={{ textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                  {formatearNumero(fila.litrosRuta)} L
                                </td>
                                <td style={{ textAlign: 'right', fontWeight: 800, color: tieneCalculo ? '#2563eb' : 'var(--rc-muted)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                  <div>{formatearNumero(fila.litrosQuesera)} L</div>
                                  {fila.litrosSinConfirmar > 0 && (
                                    <div style={{ fontSize: '10px', fontWeight: 700, color: '#d97706' }}>
                                      Emparejado ({formatearNumero(fila.litrosSinConfirmar)} L sin conf.)
                                    </div>
                                  )}
                                </td>
                                <td
                                  style={{
                                    textAlign: 'right',
                                    fontWeight: 900,
                                    fontVariantNumeric: 'tabular-nums',
                                    whiteSpace: 'nowrap',
                                    color: !tieneCalculo
                                      ? 'var(--rc-muted)'
                                      : fila.merma > 0
                                        ? '#dc2626'
                                        : fila.merma < 0
                                          ? '#059669'
                                          : 'var(--rc-muted)',
                                  }}
                                >
                                  {tieneCalculo ? formatearBalanceLitros(fila.merma) : '0 L'}
                                </td>
                                <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                                  {!tieneCalculo ? (
                                    <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '10.5px', fontWeight: 800, background: 'rgba(245, 158, 11, 0.14)', color: '#d97706' }}>
                                      Sin Conf. (Emp.)
                                    </span>
                                  ) : esMermaAlta ? (
                                    <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '10.5px', fontWeight: 800, background: 'rgba(239, 68, 68, 0.14)', color: '#dc2626' }}>
                                      {fila.pct}% Alta{fila.parcial ? ' · Parc.' : ''}
                                    </span>
                                  ) : esMermaLeve ? (
                                    <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '10.5px', fontWeight: 800, background: 'rgba(245, 158, 11, 0.14)', color: '#d97706' }}>
                                      {fila.pct}% Leve{fila.parcial ? ' · Parc.' : ''}
                                    </span>
                                  ) : esSobrante ? (
                                    <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '10.5px', fontWeight: 800, background: 'rgba(16, 185, 129, 0.14)', color: '#059669' }}>
                                      +{fila.pct}% Sob.{fila.parcial ? ' · Parc.' : ''}
                                    </span>
                                  ) : (
                                    <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '10.5px', fontWeight: 800, background: 'rgba(16, 185, 129, 0.14)', color: '#059669' }}>
                                      0.00% {fila.parcial ? 'Parcial' : 'OK'}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                      {filasMermaFecha.length > 0 && (
                        <tfoot>
                          <tr>
                            <td colSpan={3}>
                              TOTAL PERÍODO ({formatearFechaLocal(fechaDesde)} al {formatearFechaLocal(fechaHasta)})
                            </td>
                            <td style={{ textAlign: 'right' }}>{formatearNumero(lRuta)} L</td>
                            <td style={{ textAlign: 'right', color: '#2563eb' }}>{formatearNumero(lQuesera)} L</td>
                            <td style={{ textAlign: 'right', color: diff > 0 ? '#dc2626' : diff < 0 ? '#059669' : 'var(--rc-text)' }}>
                              {formatearBalanceLitros(diff)}
                            </td>
                            <td style={{ textAlign: 'center', color: diff > 0 && parseFloat(pctMerma) > 1.0 ? '#dc2626' : '#059669' }}>
                              {pctMerma}%
                            </td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </div>
              )}

              {/* SECCIÓN 2: DESGLOSE DE FINCAS RECOGIDAS, FECHAS Y OBSERVACIONES */}
              {(vistaSeccion === 'FINCAS' || vistaSeccion === 'TODO') && (
                <div style={{ padding: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--rc-text)', display: 'flex', alignItems: 'center', gap: '7px' }}>
                      <i className="fa-solid fa-list-check" style={{ color: '#2563eb' }}></i>
                      FINCAS RECOGIDAS, FECHAS Y OBSERVACIONES
                      <span style={{ fontSize: '11px', background: 'rgba(37, 99, 235, 0.14)', color: '#2563eb', padding: '2px 8px', borderRadius: '999px', fontWeight: 800 }}>
                        {fincas.length}
                      </span>
                    </div>
                  </div>

                  <div className="table-responsive" style={{ margin: 0, border: '1px solid var(--rc-border)', borderRadius: '12px', overflow: 'hidden' }}>
                    <table className="tzl-rc-table">
                      <thead>
                        <tr>
                          <th style={{ width: '15%', textAlign: 'center' }}>Fecha</th>
                          <th style={{ width: '30%', textAlign: 'left' }}>Finca / Propietario</th>
                          <th style={{ width: '15%', textAlign: 'center' }}>Tipo Leche</th>
                          <th style={{ width: '15%', textAlign: 'right' }}>Litros</th>
                          <th style={{ width: '20%', textAlign: 'left' }}>Observaciones</th>
                          <th style={{ width: '5%', textAlign: 'center' }}>Ticket</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fincas.length === 0 ? (
                          <tr>
                            <td colSpan={6} style={{ textAlign: 'center', padding: '18px', color: 'var(--rc-muted)', fontStyle: 'italic' }}>
                              Sin fincas registradas en este período
                            </td>
                          </tr>
                        ) : (
                          fincas.map((f: any, fIdx: number) => {
                            const fLitros = Number(f.litros || f.Litros || 0);
                            const fFecha = formatearFechaLocal(f.fecha || f.Fecha);
                            const fNombre = (f.fincaNombre || f.FincaNombre || `Finca #${f.fincaId || f.FincaId || ''}`).toUpperCase();
                            const fProp = (f.propietario || f.Propietario || '').trim();
                            const fTipo = (f.tipoLeche || f.TipoLeche || 'VACA').toUpperCase();
                            const fObs = limpiarObservacionFinca(f.observacion || f.Observacion || '');
                            const fTicket = f.ticketControlId || f.TicketControlId || '';

                            let tipoBadge = (
                              <span style={{ background: 'rgba(14, 165, 233, 0.14)', color: '#0284c7', padding: '2px 8px', borderRadius: '6px', fontSize: '10.5px', fontWeight: 800, textTransform: 'uppercase' }}>
                                VACA
                              </span>
                            );
                            if (fTipo.includes('BUF') || fTipo.includes('BÚF')) {
                              tipoBadge = (
                                <span style={{ background: 'rgba(139, 92, 246, 0.16)', color: '#7c3aed', padding: '2px 8px', borderRadius: '6px', fontSize: '10.5px', fontWeight: 800, textTransform: 'uppercase' }}>
                                  BÚFALA
                                </span>
                              );
                            } else if (fTipo.includes('ACID') || fTipo.includes('ÁCID')) {
                              tipoBadge = (
                                <span style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#d97706', padding: '2px 8px', borderRadius: '6px', fontSize: '10.5px', fontWeight: 800, textTransform: 'uppercase' }}>
                                  ÁCIDA
                                </span>
                              );
                            }

                            return (
                              <tr key={fIdx}>
                                <td style={{ fontWeight: 700, whiteSpace: 'nowrap', textAlign: 'center' }}>
                                  <i className="fa-regular fa-calendar-days" style={{ color: '#2563eb', marginRight: '5px', fontSize: '11px' }}></i>
                                  {fFecha}
                                </td>
                                <td style={{ fontWeight: 800, textAlign: 'left' }}>
                                  <div>{fNombre}</div>
                                  {fProp && <div style={{ fontSize: '11px', color: 'var(--rc-muted)', fontWeight: 600 }}>{fProp}</div>}
                                </td>
                                <td style={{ textAlign: 'center' }}>{tipoBadge}</td>
                                <td style={{ fontWeight: 900, color: '#059669', textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                                  {formatearNumero(fLitros)} L
                                </td>
                                <td style={{ fontSize: '12px', textAlign: 'left' }}>
                                  {fObs ? (
                                    <div style={{ background: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(245, 158, 11, 0.35)', borderLeft: '3px solid #f59e0b', borderRadius: '6px', padding: '4px 8px', fontWeight: 600, color: 'var(--rc-text-sec)' }}>
                                      <i className="fa-solid fa-comment-dots" style={{ color: '#d97706', marginRight: '4px' }}></i>
                                      {fObs}
                                    </div>
                                  ) : (
                                    <span style={{ fontStyle: 'italic', color: 'var(--rc-muted)' }}>Sin observaciones</span>
                                  )}
                                </td>
                                <td style={{ textAlign: 'center', fontSize: '11px', color: 'var(--rc-muted)', fontWeight: 700 }}>
                                  {fTicket ? (
                                    <span style={{ background: 'var(--rc-surface-alt)', border: '1px solid var(--rc-border)', padding: '2px 6px', borderRadius: '5px' }}>#{fTicket}</span>
                                  ) : '-'}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}

      {/* BOTONES INFERIORES */}
      <div style={{ marginTop: '16px', display: 'flex', gap: '10px', justifyContent: 'flex-end', flexWrap: 'wrap' }} className="no-capture">
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => onCapturar(containerRef.current, `Relacion_Choferes_${fechaDesde}_al_${fechaHasta}`)}
          style={{ fontWeight: 700, borderRadius: '8px', padding: '8px 16px' }}
        >
          <i className="fa-solid fa-camera"></i> Capturar Imagen
        </button>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => window.print()}
          style={{ fontWeight: 700, borderRadius: '8px', padding: '8px 16px' }}
        >
          <i className="fa-solid fa-print"></i> Imprimir Reporte
        </button>
        <button
          type="button"
          className="btn btn-success"
          onClick={() => {
            if (containerRef.current) {
              onExportarExcel(containerRef.current.innerHTML, `Relacion_Choferes_${fechaDesde}_al_${fechaHasta}`);
            }
          }}
          style={{ fontWeight: 700, borderRadius: '8px', padding: '8px 18px', background: '#059669', color: '#ffffff', border: 'none', boxShadow: '0 2px 6px rgba(16,185,129,0.3)' }}
        >
          <i className="fa-solid fa-file-excel"></i> Exportar a Excel
        </button>
      </div>
    </div>
  );
};

// =========================================================================
// MODALES ADICIONALES (ENTREGAS COMPAÑÍA, HISTORIAL PRECIOS, RECIBO)
// =========================================================================

const ModalDetalleEntregasCompania: React.FC<{ compania: any; onClose: () => void }> = ({ compania, onClose }) => {
  const entregas = compania.entregasDetalle || [];
  const compNombre = compania.companiaNombre || compania.nombre;
  const totalLitros = entregas.reduce((acc: number, e: any) => acc + Number(e.litros || 0), 0);
  const cantViajes = entregas.length;
  const promedio = cantViajes > 0 ? Math.round(totalLitros / cantViajes) : 0;

  return createPortal(
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(3px)',
        padding: '16px',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '900px',
          background: '#ffffff',
          borderRadius: '14px',
          boxShadow: '0 20px 50px rgba(0,0,0,0.4)',
        }}
      >
        <div
          style={{
            background: '#0f172a',
            borderRadius: '14px 14px 0 0',
            padding: '16px 22px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            color: '#ffffff',
          }}
        >
          <div>
            <div style={{ fontSize: '16px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>Entregas:</span>
              <span style={{ color: '#38bdf8' }}>{compNombre}</span>
            </div>
            <div style={{ fontSize: '12px', color: '#94a3b8' }}>Recepciones y despachos registrados en planta</div>
          </div>

          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <div style={{ background: 'rgba(16, 185, 129, 0.2)', padding: '4px 10px', borderRadius: '6px', textAlign: 'right' }}>
              <div style={{ fontSize: '10px', color: '#6ee7b7' }}>TOTAL</div>
              <strong style={{ color: '#34d399', fontSize: '14px' }}>{formatearNumero(totalLitros)} L</strong>
            </div>
            <div style={{ background: 'rgba(59, 130, 246, 0.2)', padding: '4px 10px', borderRadius: '6px', textAlign: 'right' }}>
              <div style={{ fontSize: '10px', color: '#93c5fd' }}>VIAJES</div>
              <strong style={{ color: '#60a5fa', fontSize: '14px' }}>{cantViajes}</strong>
            </div>
            <div style={{ background: 'rgba(255, 255, 255, 0.1)', padding: '4px 10px', borderRadius: '6px', textAlign: 'right' }}>
              <div style={{ fontSize: '10px', color: '#cbd5e1' }}>PROMEDIO</div>
              <strong style={{ color: '#f8fafc', fontSize: '14px' }}>{formatearNumero(promedio)} L</strong>
            </div>
            <button
              type="button"
              onClick={onClose}
              style={{ background: 'none', border: 'none', color: '#cbd5e1', fontSize: '22px', cursor: 'pointer', marginLeft: '8px' }}
            >
              &times;
            </button>
          </div>
        </div>

        <div style={{ padding: '16px 20px', maxHeight: '420px', overflowY: 'auto' }}>
          <table className="table-reporte-demarcada" style={{ fontSize: '12.5px' }}>
            <thead>
              <tr>
                <th style={{ width: '130px' }}>Fecha</th>
                <th style={{ width: '110px' }}>Litros</th>
                <th style={{ width: '190px' }}>Chofer</th>
                <th>Observación / Detalles</th>
              </tr>
            </thead>
            <tbody>
              {entregas.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ padding: '24px', color: '#94a3b8' }}>
                    No hay entregas registradas en este período.
                  </td>
                </tr>
              ) : (
                entregas.map((e: any, idx: number) => (
                  <tr key={idx}>
                    <td>{formatearFechaLocal(e.fecha)}</td>
                    <td style={{ fontWeight: 800, color: '#047857' }}>{formatearNumero(e.litros)} L</td>
                    <td>{e.conductorNombre || e.choferNombre || 'OTROS'}</td>
                    <td className="text-left">{limpiarObservacionFinca(e.observacion) || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div style={{ padding: '12px 20px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', borderRadius: '0 0 14px 14px', display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-outline" onClick={onClose} style={{ fontSize: '12px', padding: '6px 14px' }}>
            Cerrar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

const ModalHistorialPrecios: React.FC<{ historial: any[]; onClose: () => void }> = ({ historial, onClose }) => {
  return createPortal(
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(3px)',
        padding: '16px',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '800px',
          background: '#ffffff',
          borderRadius: '14px',
          boxShadow: '0 20px 50px rgba(0,0,0,0.4)',
        }}
      >
        <div
          style={{
            background: '#0f172a',
            borderRadius: '14px 14px 0 0',
            padding: '16px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            color: '#ffffff',
          }}
        >
          <div style={{ fontSize: '15px', fontWeight: 800 }}>
            <i className="fa-solid fa-clock-rotate-left" style={{ marginRight: '8px', color: '#38bdf8' }}></i> Historial de Precios y Tarifas (Log)
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'rgba(255,255,255,0.16)', border: 'none', color: '#ffffff', width: '30px', height: '30px', borderRadius: '8px', fontSize: '18px', cursor: 'pointer' }}
          >
            &times;
          </button>
        </div>

        <div style={{ padding: '16px 20px', maxHeight: '400px', overflowY: 'auto' }}>
          <table className="table-reporte-demarcada" style={{ fontSize: '12px' }}>
            <thead>
              <tr>
                <th>Fecha/Hora</th>
                <th>Entidad / Finca</th>
                <th>Precio Ant.</th>
                <th>Precio Nuevo</th>
                <th>Usuario</th>
                <th>Observación</th>
              </tr>
            </thead>
            <tbody>
              {historial.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: '24px', color: '#94a3b8' }}>
                    Sin registros en el log de auditoría.
                  </td>
                </tr>
              ) : (
                historial.map((h: any, idx: number) => (
                  <tr key={idx}>
                    <td>{formatearFechaLocal(h.fechaCambio || h.fecha)}</td>
                    <td className="text-left" style={{ fontWeight: 700 }}>{h.entidadNombre || h.nombreFinca || '-'}</td>
                    <td>${Number(h.precioAnteriorUSD || 0).toFixed(4)}</td>
                    <td style={{ color: '#047857', fontWeight: 800 }}>${Number(h.precioNuevoUSD || 0).toFixed(4)}</td>
                    <td>{h.usuarioNombre || 'Admin'}</td>
                    <td className="text-left">{h.observacion || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div style={{ padding: '12px 20px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', borderRadius: '0 0 14px 14px', display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

const ModalReciboLiquidacion: React.FC<{
  datos: any;
  tasaBcv: number;
  onClose: () => void;
  onCapturar: (el: HTMLElement | null, titulo: string) => void;
}> = ({ datos, tasaBcv, onClose, onCapturar }) => {
  const reciboRef = useRef<HTMLDivElement>(null);
  const nomFinca = datos.fincaNombre || datos.nombre;
  const prop = datos.propietario || '';
  const litros = Number(datos.totalLitros || 0);
  const totalUSD = Number(datos.totalUSD || 0);
  const adelUSD = Number(datos.totalAdelantosUSD || 0);
  const netoUSD = Math.max(0, totalUSD - adelUSD);
  const netoBs = Number(datos.totalNetoBs || netoUSD * tasaBcv);

  return createPortal(
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(3px)',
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
          boxShadow: '0 20px 50px rgba(0,0,0,0.4)',
        }}
      >
        <div ref={reciboRef} style={{ padding: '24px' }}>
          <div style={{ textAlign: 'center', borderBottom: '2px dashed #cbd5e1', paddingBottom: '16px', marginBottom: '16px' }}>
            <div style={{ fontSize: '18px', fontWeight: 900, color: '#0f172a' }}>RECIBO OFICIAL DE LIQUIDACIÓN</div>
            <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>Transporte de Leche & Control de Pagos</div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#64748b' }}>Finca:</span>
              <strong style={{ color: '#0f172a' }}>{nomFinca}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#64748b' }}>Propietario:</span>
              <span style={{ fontWeight: 700 }}>{prop || '-'}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#64748b' }}>C.I. / RIF:</span>
              <span style={{ fontFamily: 'monospace' }}>{datos.cedulaRIF || datos.cedula || '-'}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#64748b' }}>Cuenta Bancaria:</span>
              <span style={{ fontFamily: 'monospace', color: '#1d4ed8', fontWeight: 700 }}>{datos.numeroCuenta || '-'}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #f1f5f9', paddingTop: '8px' }}>
              <span style={{ color: '#64748b' }}>Litros Entregados:</span>
              <strong style={{ color: '#047857' }}>{formatearNumero(litros)} L</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#64748b' }}>Monto Bruto USD:</span>
              <strong>${formatearNumero(totalUSD, 2)}</strong>
            </div>
            {adelUSD > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', color: '#e11d48' }}>
                <span>(-) Adelantos Descontados:</span>
                <strong>-${formatearNumero(adelUSD, 2)}</strong>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#64748b' }}>Tasa BCV Aplicada:</span>
              <span>Bs. {formatearNumero(tasaBcv, 4)}</span>
            </div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                borderTop: '2px solid #0f172a',
                paddingTop: '10px',
                marginTop: '6px',
                fontSize: '15px',
              }}
            >
              <strong style={{ color: '#0f172a' }}>TOTAL NETO PAGADO:</strong>
              <strong style={{ color: '#047857', fontSize: '17px' }}>Bs. {formatearNumero(netoBs, 2)}</strong>
            </div>
          </div>
        </div>

        <div style={{ padding: '14px 20px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', borderRadius: '0 0 16px 16px', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Cerrar
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onCapturar(reciboRef.current, `Recibo_${nomFinca.replace(/\s+/g, '_')}`)}
            style={{ background: '#2563eb' }}
          >
            <i className="fa-solid fa-camera"></i> Capturar Recibo
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default ReportesPage;
