import { getHoyLocalYMD, formatFechaLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import Swal from 'sweetalert2';
import {
  Printer,
  CheckCircle2,
  Lock,
  ShieldCheck,
  Check,
  Droplets,
  Scale,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Save,
  ExternalLink,
  Settings,
  Plus,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { catalogosApi } from '@/api/catalogos.api';
import { operacionesApi } from '@/api/operaciones.api';
import { finanzasApi } from '@/api/finanzas.api';
import { useAuth } from '@/hooks/useAuth';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import { useAuthStore } from '@/stores/authStore';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import type { ControlTanquesDiarioDto, CicloSemanalDto, TanqueReceptoriaDto, GuardarTanqueReceptoriaDto } from '@/types';

interface MovimientoTanqueFila {
  id: number;
  fecha: string;
  chofer: string;
  litros: number;
  tipoMovimiento: 'ENTRADA' | 'SALIDA';
  tipoLeche: string;
  diferencias: number;
  porTipoLeche: string;
  detalle?: string;
  saldoTanque?: number;
}

interface ControlTanquesPageProps {
  onVerBalance?: () => void;
}

export const ControlTanquesPage: React.FC<ControlTanquesPageProps> = ({ onVerBalance }) => {
  const { isAdmin } = useAuth();
  const { canEdit, canDelete } = useModulePermissions('BALANCE');
  const hasBufala = useAuthStore((s) => s.hasTenantModule('MOD_LECHE_BUFALA'));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [fechaDocumento, setFechaDocumento] = useState<string>(() => getHoyLocalYMD());
  const [filtroMov, setFiltroMov] = useState<'TODOS' | 'ENTRADA' | 'SALIDA'>('TODOS');
  const [filtroTipoLeche, setFiltroTipoLeche] = useState<'TODOS' | 'VACA' | 'BUFALA' | 'ACIDA'>('TODOS');
  const [estadoGuardado, setEstadoGuardado] = useState<'idle' | 'saving' | 'saved'>('idle');
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInitialLoadRef = useRef<boolean>(true);

  // Lecturas dinámicas por TanqueId: { [tanqueId]: { inicial, final } }
  const [lecturasTanques, setLecturasTanques] = useState<Record<number, { inicial: number; final: number }>>({});

  // Modal CRUD Configurar Tanques
  const [modalConfigTanques, setModalConfigTanques] = useState(false);
  const [tanqueEditId, setTanqueEditId] = useState<number | null>(null);
  const [formTanque, setFormTanque] = useState<GuardarTanqueReceptoriaDto>({
    nombre: '',
    capacidadLitros: 10000,
    tipoLeche: 'VACA',
    orden: 1,
    activo: true,
    observaciones: '',
  });

  // Catálogo dinámico de tanques/silos de la empresa
  const { data: tanquesCatalogo = [], isLoading: loadingTanques } = useQuery<TanqueReceptoriaDto[]>({
    queryKey: ['tanques-receptoria'],
    queryFn: () => operacionesApi.getTanquesReceptoria(false),
  });

  const tanquesActivos = useMemo(
    () => tanquesCatalogo.filter((t) => t.activo).sort((a, b) => (a.orden - b.orden) || (a.id - b.id)),
    [tanquesCatalogo]
  );

  const guardarTanqueMutation = useMutation({
    mutationFn: async (dto: GuardarTanqueReceptoriaDto): Promise<{ message?: string }> =>
      tanqueEditId
        ? await operacionesApi.actualizarTanqueReceptoria(tanqueEditId, dto)
        : await operacionesApi.crearTanqueReceptoria(dto),
    onSuccess: (res) => {
      toast.success(res.message || 'Tanque guardado');
      queryClient.invalidateQueries({ queryKey: ['tanques-receptoria'] });
      setTanqueEditId(null);
      setFormTanque({
        nombre: '',
        capacidadLitros: 10000,
        tipoLeche: 'VACA',
        orden: (tanquesCatalogo.length || 0) + 1,
        activo: true,
        observaciones: '',
      });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al guardar tanque'),
  });

  const eliminarTanqueMutation = useMutation({
    mutationFn: (id: number) => operacionesApi.eliminarTanqueReceptoria(id),
    onSuccess: (res) => {
      toast.success(res.message || 'Tanque eliminado');
      queryClient.invalidateQueries({ queryKey: ['tanques-receptoria'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al eliminar tanque'),
  });

  // Consulta del registro diario del backend para la fecha seleccionada
  const { data: controlTanques, isLoading } = useQuery<ControlTanquesDiarioDto | null>({
    queryKey: ['control-tanques-diario', fechaDocumento],
    queryFn: () => operacionesApi.getControlTanquesDiario(fechaDocumento),
  });

  const { data: empresaConfig } = useQuery({
    queryKey: ['empresa-config'],
    queryFn: () => catalogosApi.getEmpresaConfig(),
  });

  const { data: ciclos = [] } = useQuery<CicloSemanalDto[]>({
    queryKey: ['ciclos-semanales'],
    queryFn: () => finanzasApi.getCiclos(),
  });

  const cicloActualId = useMemo(() => {
    const match = ciclos.find((c) => {
      const ini = String(c.fechaInicio || '').split('T')[0];
      const fin = String(c.fechaFin || '').split('T')[0];
      return ini && fin && fechaDocumento >= ini && fechaDocumento <= fin;
    });
    return match ? String(match.id) : '';
  }, [ciclos, fechaDocumento]);

  const navegarDia = (delta: number) => {
    if (delta === 0) {
      setFechaDocumento(getHoyLocalYMD());
      return;
    }
    const [y, m, d] = fechaDocumento.split('-').map(Number);
    const dt = new Date(y || new Date().getFullYear(), ((m || (new Date().getMonth() + 1)) - 1), (d || new Date().getDate()) + delta, 12, 0, 0);
    setFechaDocumento(formatFechaLocalYMD(dt));
  };

  const puedeConfirmar = isAdmin || canEdit;
  const puedeAnularBloqueo = isAdmin || canDelete;

  const puedeModificar = useMemo(() => {
    if (puedeAnularBloqueo) return true;
    if (!canEdit) return false;
    if (controlTanques?.puedeModificar === false) return false;
    if (controlTanques?.cierreConfirmado) return false;
    return true;
  }, [puedeAnularBloqueo, canEdit, controlTanques]);

  const aperturaBloqueada = useMemo(() => {
    if (puedeAnularBloqueo) return false;
    return !!controlTanques?.aperturaConfirmada;
  }, [puedeAnularBloqueo, controlTanques]);

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [fechaDocumento]);

  // Cargar lecturas dinámicas recibidas del backend (JSON dinámico o fallback legacy t1..t5)
  useEffect(() => {
    isInitialLoadRef.current = true;
    const nextMap: Record<number, { inicial: number; final: number }> = {};

    let parsedJson: Record<string, { inicial?: number; final?: number }> | null = null;
    if (controlTanques?.lecturasTanquesJson) {
      try {
        parsedJson = JSON.parse(controlTanques.lecturasTanquesJson);
      } catch {
        parsedJson = null;
      }
    }

    const legacyIni = [
      controlTanques?.tanque1Inicial || 0,
      controlTanques?.tanque2Inicial || 0,
      controlTanques?.tanque3Inicial || 0,
      controlTanques?.tanque4Inicial || 0,
      controlTanques?.tanque5Inicial || 0,
    ];
    const legacyFin = [
      controlTanques?.tanque1Final || 0,
      controlTanques?.tanque2Final || 0,
      controlTanques?.tanque3Final || 0,
      controlTanques?.tanque4Final || 0,
      controlTanques?.tanque5Final || 0,
    ];

    const sinLegacyIni = legacyIni.every((v) => v === 0) && (controlTanques?.totalInicialLitros || 0) > 0;

    tanquesActivos.forEach((t, idx) => {
      if (parsedJson && parsedJson[String(t.id)]) {
        nextMap[t.id] = {
          inicial: Number(parsedJson[String(t.id)].inicial || 0),
          final: Number(parsedJson[String(t.id)].final || 0),
        };
      } else {
        const iniVal = sinLegacyIni && idx === tanquesActivos.length - 1
          ? (controlTanques?.totalInicialLitros || 0)
          : (legacyIni[idx] || 0);
        nextMap[t.id] = {
          inicial: iniVal,
          final: legacyFin[idx] || 0,
        };
      }
    });

    setLecturasTanques(nextMap);
    setTimeout(() => {
      isInitialLoadRef.current = false;
    }, 300);
  }, [controlTanques, fechaDocumento, tanquesActivos]);

  // Transformar FilasRecepcionJson a filas de movimientos (ENTRADAS Y SALIDAS)
  const filasMovimientos = useMemo<MovimientoTanqueFila[]>(() => {
    if (!controlTanques?.filasRecepcionJson) return [];
    try {
      const parsed = JSON.parse(controlTanques.filasRecepcionJson);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((item: any) => item && (item.litros > 0 || item.litrosRuta > 0 || item.litrosRecepcion > 0 || item.chofer || item.choferRuta))
        .map((item: any, idx: number) => {
          const mov: 'ENTRADA' | 'SALIDA' =
            String(item.tipoMovimiento || '').toUpperCase() === 'SALIDA' ? 'SALIDA' : 'ENTRADA';
          const chofer = item.chofer || item.choferRuta || (mov === 'SALIDA' ? 'Despacho Planta' : 'Chofer Conductor');
          const litros = Number(item.litros ?? item.litrosRecepcion ?? item.litrosRuta ?? 0);
          const tipoLeche = item.tipoLeche || 'VACA';
          // En BD DiferenciaLitros = Esperado - Recibido (merma positiva); en Kárdex mostramos Recibido - Esperado (- merma / + sobrante)
          const difRaw = Number(item.diferencias ?? item.diferencia ?? 0);
          const diferencias = difRaw === 0 ? 0 : -difRaw;
          const porTipoLeche = item.porTipoLeche || 'GENERAL';
          const detalleRaw = String(item.detalle || item.recepcionObs || (mov === 'ENTRADA' ? 'Descarga en Silo' : 'Salida Cisterna'));
          const detalle = detalleRaw
            .replace(/\[LOCAL:[^\]]+\]/gi, '')
            .replace(/\[RUTAS:[^\]]+\]/gi, '')
            .replace(/MÃ³vil/g, 'Móvil')
            .replace(/MaÃ±ana/g, 'Mañana')
            .replace(/\s{2,}/g, ' ')
            .trim() || (mov === 'ENTRADA' ? 'Descarga en Silo' : 'Salida Cisterna');

          return {
            id: item.id || idx + 1,
            fecha: item.fecha || fechaDocumento,
            chofer,
            litros,
            tipoMovimiento: mov,
            tipoLeche,
            diferencias,
            porTipoLeche,
            detalle,
          };
        })
        .sort((a, b) => {
          const fechaA = String(a.fecha || '').split('T')[0];
          const fechaB = String(b.fecha || '').split('T')[0];
          if (fechaA !== fechaB) return fechaA.localeCompare(fechaB);
          const prioA = a.tipoMovimiento === 'ENTRADA' ? 0 : 1;
          const prioB = b.tipoMovimiento === 'ENTRADA' ? 0 : 1;
          if (prioA !== prioB) return prioA - prioB;
          return (a.id || 0) - (b.id || 0);
        });
    } catch {
      return [];
    }
  }, [controlTanques?.filasRecepcionJson, fechaDocumento]);

  // Cálculos automáticos dinámicos según los tanques configurados
  const capacidadTotalPlanta = useMemo(
    () => tanquesActivos.reduce((acc, t) => acc + (Number(t.capacidadLitros) || 0), 0),
    [tanquesActivos]
  );

  const totalTanquesIniciales = useMemo(
    () => tanquesActivos.reduce((acc, t) => acc + (Number(lecturasTanques[t.id]?.inicial) || 0), 0),
    [tanquesActivos, lecturasTanques]
  );

  const totalTanquesFinales = useMemo(
    () => tanquesActivos.reduce((acc, t) => acc + (Number(lecturasTanques[t.id]?.final) || 0), 0),
    [tanquesActivos, lecturasTanques]
  );

  const totalEntradasTabla = useMemo(() => {
    const sum = filasMovimientos
      .filter((m) => m.tipoMovimiento === 'ENTRADA')
      .reduce((acc, m) => acc + (Number(m.litros) || 0), 0);
    return sum > 0 ? sum : (controlTanques?.totalEntradasRutasLitros || 0);
  }, [filasMovimientos, controlTanques?.totalEntradasRutasLitros]);

  const totalSalidasTabla = useMemo(() => {
    const sum = filasMovimientos
      .filter((m) => m.tipoMovimiento === 'SALIDA')
      .reduce((acc, m) => acc + (Number(m.litros) || 0), 0);
    return sum > 0 ? sum : (controlTanques?.totalSalidasPlantasLitros || 0);
  }, [filasMovimientos, controlTanques?.totalSalidasPlantasLitros]);

  // Total Teórico = Inicial + Entradas - Salidas
  const volumenTeoricoFinal = useMemo(() => {
    return totalTanquesIniciales + totalEntradasTabla - totalSalidasTabla;
  }, [totalTanquesIniciales, totalEntradasTabla, totalSalidasTabla]);

  // Diferencia / Variación del Día = Físico medido - Teórico
  const mermaSilo = useMemo(() => {
    return totalTanquesFinales - volumenTeoricoFinal;
  }, [totalTanquesFinales, volumenTeoricoFinal]);

  const porcentajeVariacion = useMemo(() => {
    return volumenTeoricoFinal > 0 ? (mermaSilo / volumenTeoricoFinal) * 100 : 0;
  }, [mermaSilo, volumenTeoricoFinal]);

  // Mutación Guardar
  const guardarMutation = useMutation({
    mutationFn: async (silent?: boolean) => {
      const lecturasObj: Record<string, { inicial: number; final: number }> = {};
      tanquesActivos.forEach((t) => {
        lecturasObj[String(t.id)] = {
          inicial: Number(lecturasTanques[t.id]?.inicial) || 0,
          final: Number(lecturasTanques[t.id]?.final) || 0,
        };
      });

      const getIdxVal = (idx: number, field: 'inicial' | 'final') => {
        const t = tanquesActivos[idx];
        return t ? (Number(lecturasTanques[t.id]?.[field]) || 0) : 0;
      };

      const payload: ControlTanquesDiarioDto = {
        fecha: fechaDocumento,
        tanque1Inicial: getIdxVal(0, 'inicial'),
        tanque2Inicial: getIdxVal(1, 'inicial'),
        tanque3Inicial: getIdxVal(2, 'inicial'),
        tanque4Inicial: getIdxVal(3, 'inicial'),
        tanque5Inicial: getIdxVal(4, 'inicial'),
        totalInicialLitros: totalTanquesIniciales,
        aperturaConfirmada: controlTanques?.aperturaConfirmada || false,
        totalEntradasRutasLitros: totalEntradasTabla,
        totalSalidasPlantasLitros: totalSalidasTabla,
        tanque1Final: getIdxVal(0, 'final'),
        tanque2Final: getIdxVal(1, 'final'),
        tanque3Final: getIdxVal(2, 'final'),
        tanque4Final: getIdxVal(3, 'final'),
        tanque5Final: getIdxVal(4, 'final'),
        totalFinalFisicoLitros: totalTanquesFinales,
        totalTeoricoLitros: volumenTeoricoFinal,
        diferenciaMermaLitros: mermaSilo,
        cierreConfirmado: controlTanques?.cierreConfirmado || false,
        filasRecepcionJson: controlTanques?.filasRecepcionJson || JSON.stringify(filasMovimientos),
        lecturasTanquesJson: JSON.stringify(lecturasObj),
      };
      const res = await operacionesApi.guardarControlTanquesDiario(payload);
      return { res, silent };
    },
    onSuccess: ({ res, silent }) => {
      setEstadoGuardado('saved');
      if (!silent) {
        toast.success(res.message || 'Control de tanques guardado correctamente');
      }
      queryClient.invalidateQueries({ queryKey: ['control-tanques-diario'] });
      queryClient.invalidateQueries({ queryKey: ['balance-receptoria'] });
      queryClient.invalidateQueries({ queryKey: ['balance-volumetrico-api'] });
    },
    onError: () => {
      setEstadoGuardado('idle');
    },
  });

  const triggerAutoSave = () => {
    if (!puedeModificar || isInitialLoadRef.current) return;
    setEstadoGuardado('saving');
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      guardarMutation.mutate(true);
    }, 1200);
  };

  // Mutación Confirmar Apertura
  const confirmarAperturaMutation = useMutation({
    mutationFn: async () => {
      await guardarMutation.mutateAsync(true);
      return await operacionesApi.confirmarAperturaTanques(fechaDocumento);
    },
    onSuccess: (res) => {
      Swal.fire({
        title: '¡Apertura Confirmada!',
        text: res.message || 'Los litros matutinos quedaron asegurados y no se deberían modificar hacia atrás.',
        icon: 'success',
        confirmButtonColor: '#10b981',
      });
      queryClient.invalidateQueries({ queryKey: ['control-tanques-diario'] });
      queryClient.invalidateQueries({ queryKey: ['balance-receptoria'] });
      queryClient.invalidateQueries({ queryKey: ['balance-volumetrico-api'] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || 'Error al confirmar apertura');
    },
  });

  // Mutación Confirmar Cierre
  const confirmarCierreMutation = useMutation({
    mutationFn: async () => {
      await guardarMutation.mutateAsync(true);
      return await operacionesApi.confirmarCierreTanques(fechaDocumento);
    },
    onSuccess: (res) => {
      Swal.fire({
        title: '¡Cierre Diario Confirmado!',
        text:
          res.message ||
          'El formulario diario queda cerrado y conciliado. Solo un Administrador podrá modificar datos.',
        icon: 'success',
        confirmButtonColor: '#1e3a8a',
      });
      queryClient.invalidateQueries({ queryKey: ['control-tanques-diario'] });
      queryClient.invalidateQueries({ queryKey: ['balance-receptoria'] });
      queryClient.invalidateQueries({ queryKey: ['balance-volumetrico-api'] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || 'Error al confirmar cierre');
    },
  });

  const handleConfirmarApertura = async () => {
    const res = await Swal.fire({
      title: '¿Confirmar Apertura de Tanques?',
      html: `
        <div class="text-left text-xs text-gray-700 space-y-2 p-1">
          <p>Fecha: <strong>${fechaDocumento}</strong></p>
          <p>Total Litros Matutinos en Tanques: <strong class="text-blue-700 text-sm">${totalTanquesIniciales.toLocaleString()} Lts</strong></p>
          <div class="bg-blue-50 border border-blue-200 rounded p-2 text-blue-900 mt-2">
            ℹ️ Al confirmar la apertura matutina, estos litros quedan validados y asegurados hacia atrás para que no se modifiquen.
          </div>
        </div>
      `,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Sí, Confirmar Apertura',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#10b981',
    });
    if (res.isConfirmed) {
      confirmarAperturaMutation.mutate();
    }
  };

  const handleConfirmarCierre = async () => {
    const res = await Swal.fire({
      title: '¿Confirmar Cierre Diario?',
      html: `
        <div class="text-left text-xs text-gray-700 space-y-2 p-1">
          <p>Fecha: <strong>${fechaDocumento}</strong></p>
          <p>Total Inicial: <strong>${totalTanquesIniciales.toLocaleString()} Lts</strong></p>
          <p>Total Entradas Ruta: <strong class="text-emerald-700">+${totalEntradasTabla.toLocaleString()} Lts</strong></p>
          <p>Total Salidas Despachos: <strong class="text-rose-700">-${totalSalidasTabla.toLocaleString()} Lts</strong></p>
          <p>Total Teórico Esperado: <strong>${volumenTeoricoFinal.toLocaleString()} Lts</strong></p>
          <p>Total Físico Medido: <strong class="text-blue-700">${totalTanquesFinales.toLocaleString()} Lts</strong></p>
          <p>Diferencia / Variación: <strong class="${mermaSilo >= 0 ? 'text-emerald-700' : 'text-rose-700'}">${mermaSilo > 0 ? '+' : ''}${mermaSilo.toLocaleString()} Lts</strong></p>
          <div class="bg-amber-50 border border-amber-200 rounded p-2 text-amber-900 mt-2 font-semibold">
            ⚠️ Al confirmar el cierre diario, el registro queda cerrado para choferes y supervisores.
          </div>
        </div>
      `,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Sí, Confirmar Cierre Diario',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#dc2626',
    });
    if (res.isConfirmed) {
      confirmarCierreMutation.mutate();
    }
  };

  // Ocupación en tiempo real de planta
  const volumenEnPlantaActual = totalTanquesFinales > 0 ? totalTanquesFinales : Math.max(0, volumenTeoricoFinal);
  const porcentajeOcupacionPlanta = capacidadTotalPlanta > 0 ? Math.round((volumenEnPlantaActual / capacidadTotalPlanta) * 100) : 0;
  const litrosLibresPlanta = Math.max(0, capacidadTotalPlanta - volumenEnPlantaActual);

  // Calcular saldo corrido en tanque fila por fila (1:1 V2_3_11_26) y aplicar filtros rápidos
  const filasConSaldo = useMemo<MovimientoTanqueFila[]>(() => {
    let saldoCorrido = totalTanquesIniciales;
    return filasMovimientos.map((m) => {
      saldoCorrido += m.tipoMovimiento === 'ENTRADA' ? (Number(m.litros) || 0) : -(Number(m.litros) || 0);
      return { ...m, saldoTanque: saldoCorrido };
    });
  }, [filasMovimientos, totalTanquesIniciales]);

  const filasFiltradas = useMemo(() => {
    return filasConSaldo.filter((m) => {
      if (filtroMov !== 'TODOS' && m.tipoMovimiento !== filtroMov) return false;
      if (filtroTipoLeche !== 'TODOS') {
        const t = String(m.tipoLeche || 'VACA').toUpperCase();
        if (filtroTipoLeche === 'BUFALA' && !t.includes('BUFAL')) return false;
        if (filtroTipoLeche === 'ACIDA' && !t.includes('ACID') && !t.includes('ÁCID')) return false;
        if (filtroTipoLeche === 'VACA' && (t.includes('BUFAL') || t.includes('ACID') || t.includes('ÁCID'))) return false;
      }
      return true;
    });
  }, [filasConSaldo, filtroMov, filtroTipoLeche]);

  const resumenPorLeche = useMemo(() => {
    let entVaca = 0, entBufala = 0, entAcida = 0;
    let salVaca = 0, salBufala = 0, salAcida = 0;
    for (const m of filasMovimientos) {
      const l = Number(m.litros) || 0;
      const t = String(m.tipoLeche || 'VACA').toUpperCase();
      const esEnt = m.tipoMovimiento === 'ENTRADA';
      if (t.includes('BUFAL')) {
        if (esEnt) entBufala += l; else salBufala += l;
      } else if (t.includes('ACID') || t.includes('ÁCID')) {
        if (esEnt) entAcida += l; else salAcida += l;
      } else {
        if (esEnt) entVaca += l; else salVaca += l;
      }
    }
    return { entVaca, entBufala, entAcida, salVaca, salBufala, salAcida };
  }, [filasMovimientos]);

  // Definición de Columnas para <DataTable /> (Regla Maestra #2 + 1:1 V2_3_11_26)
  const columns = useMemo<ColumnDef<MovimientoTanqueFila>[]>(
    () => [
      {
        header: 'CHOFER / DETALLE',
        accessorKey: 'chofer',
        sortable: true,
        width: '32%',
        style: { maxWidth: '280px', paddingLeft: '14px', paddingRight: '10px' },
        cell: (row: MovimientoTanqueFila) => (
          <div className="flex flex-col min-w-0 max-w-[260px]">
            <span className="font-extrabold text-slate-800 text-xs sm:text-sm truncate" title={row.chofer}>
              {row.chofer}
            </span>
            {row.detalle && (
              <span className="text-[11px] text-slate-500 font-medium truncate" title={row.detalle}>
                {row.detalle}
              </span>
            )}
          </div>
        ),
      },
      {
        header: 'TIPO LECHE',
        accessorKey: 'tipoLeche',
        sortable: true,
        className: 'text-center',
        width: '12%',
        style: { paddingLeft: '8px', paddingRight: '8px', whiteSpace: 'nowrap' },
        cell: (row: MovimientoTanqueFila) => {
          const t = (row.tipoLeche || 'VACA').toUpperCase();
          let badgeClass = 'bg-blue-50 text-blue-800 border-blue-200';
          if (t.includes('BUFALA') || t.includes('BÚFALA')) badgeClass = 'bg-teal-50 text-teal-800 border-teal-300';
          if (t.includes('ACIDA') || t.includes('ÁCIDA')) badgeClass = 'bg-rose-50 text-rose-800 border-rose-300';
          return (
            <span className={`px-2.5 py-0.5 rounded text-[11px] font-extrabold uppercase border ${badgeClass}`}>
              {t}
            </span>
          );
        },
      },
      {
        header: 'ENTRADA (+)',
        accessorKey: 'litros',
        sortable: true,
        className: 'text-right',
        width: '14%',
        style: { paddingLeft: '8px', paddingRight: '10px', whiteSpace: 'nowrap' },
        cell: (row: MovimientoTanqueFila) =>
          row.tipoMovimiento === 'ENTRADA' ? (
            <span className="font-black text-emerald-700 text-sm font-mono bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
              +{row.litros.toLocaleString('es-VE')} <small className="text-[10px]">L</small>
            </span>
          ) : (
            <span className="text-slate-300 font-mono text-xs">—</span>
          ),
      },
      {
        header: 'SALIDA (-)',
        accessorKey: 'tipoMovimiento',
        sortable: true,
        className: 'text-right',
        width: '14%',
        style: { paddingLeft: '8px', paddingRight: '10px', whiteSpace: 'nowrap' },
        cell: (row: MovimientoTanqueFila) =>
          row.tipoMovimiento === 'SALIDA' ? (
            <span className="font-black text-rose-700 text-sm font-mono bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
              -{row.litros.toLocaleString('es-VE')} <small className="text-[10px]">L</small>
            </span>
          ) : (
            <span className="text-slate-300 font-mono text-xs">—</span>
          ),
      },
      {
        header: 'DIFERENCIA',
        accessorKey: 'diferencias',
        sortable: true,
        className: 'text-right',
        width: '13%',
        style: { paddingLeft: '8px', paddingRight: '10px', whiteSpace: 'nowrap' },
        cell: (row: MovimientoTanqueFila) => {
          const d = row.diferencias;
          if (d > 0) {
            return (
              <span className="font-extrabold text-emerald-700 text-xs bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                +{d.toLocaleString('es-VE')} L
              </span>
            );
          }
          if (d < 0) {
            return (
              <span className="font-extrabold text-rose-700 text-xs bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                {d.toLocaleString('es-VE')} L
              </span>
            );
          }
          return <span className="text-slate-400 font-semibold text-xs">0 L</span>;
        },
      },
      {
        header: 'SALDO TANQUE',
        accessorKey: 'saldoTanque',
        sortable: true,
        className: 'text-right',
        width: '15%',
        style: { paddingLeft: '8px', paddingRight: '14px', whiteSpace: 'nowrap' },
        cell: (row: MovimientoTanqueFila) => (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded bg-slate-900 text-sky-300 text-xs font-black font-mono">
            {Number(row.saldoTanque ?? 0).toLocaleString('es-VE')} L
          </span>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-12">
      {/* 1. BARRA SUPERIOR DE ACCIONES Y NAVEGACIÓN (1:1 V2_3_11_26) */}
      <div className="print:hidden bg-white px-5 py-4 rounded-2xl shadow-sm border border-slate-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/10 text-blue-700 flex items-center justify-center font-black">
              <Droplets className="w-6 h-6 text-blue-600" />
            </div>
            <div>
              <h1 className="text-lg font-black text-slate-900 tracking-tight leading-tight">
                Control Físico de Tanques y Capacidad
              </h1>
              <p className="text-xs font-semibold text-slate-500">
                {(empresaConfig as any)?.nombreEmpresa || 'Receptoría'} • Apertura matutina, ocupación en planta, bitácora diaria y cuadre de cierre
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(isAdmin || canEdit) && (
              <button
                type="button"
                onClick={() => {
                  setTanqueEditId(null);
                  setFormTanque({
                    nombre: '',
                    capacidadLitros: 10000,
                    tipoLeche: 'VACA',
                    orden: (tanquesCatalogo.length || 0) + 1,
                    activo: true,
                    observaciones: '',
                  });
                  setModalConfigTanques(true);
                }}
                className="h-9 px-3.5 text-xs font-bold flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl shadow-xs transition-colors cursor-pointer"
                title="Agregar, editar o quitar tanques y sus capacidades"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>Configurar Tanques ({tanquesActivos.length})</span>
              </button>
            )}

            {puedeModificar && (
              <button
                type="button"
                onClick={() => guardarMutation.mutate(false)}
                disabled={guardarMutation.isPending}
                className="h-9 px-3.5 text-xs font-black flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-xs transition-colors cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {guardarMutation.isPending || estadoGuardado === 'saving'
                    ? 'Guardando...'
                    : estadoGuardado === 'saved'
                    ? '✓ Guardado'
                    : 'Guardar'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => (onVerBalance ? onVerBalance() : navigate('/balance'))}
              className="h-9 px-3.5 text-xs font-bold flex items-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl transition-colors cursor-pointer"
              title="Volver a la vista de Balance Volumétrico Integral"
            >
              <Scale className="w-4 h-4 text-indigo-600" />
              <span>Ver Balance Volumétrico</span>
              <ExternalLink className="w-3 h-3 text-indigo-400" />
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="h-9 px-3 text-xs font-bold flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-xl transition-colors cursor-pointer"
              title="Imprimir formato para bitácora física"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir / PDF</span>
            </button>
          </div>
        </div>

        {/* NAVEGACIÓN DE SEMANA Y FECHA (1:1 V2_3_11_26) */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div style={{ minWidth: '230px' }}>
              <SearchableSelect
                options={ciclos.map((c) => ({
                  value: String(c.id),
                  label: `Semana #${c.numeroSemana || c.id} (${String(c.fechaInicio || '').split('T')[0]} al ${String(c.fechaFin || '').split('T')[0]})`,
                }))}
                value={cicloActualId}
                onChange={(val) => {
                  const found = ciclos.find((c) => String(c.id) === String(val));
                  if (found?.fechaInicio) {
                    setFechaDocumento(String(found.fechaInicio).split('T')[0]);
                  }
                }}
                placeholder="Ir a semana..."
                searchPlaceholder="Buscar semana..."
                allowClear={false}
              />
            </div>

            <div className="flex items-center gap-1.5 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-300 h-9">
              <Calendar className="w-4 h-4 text-blue-600" />
              <input
                type="date"
                value={fechaDocumento}
                onChange={(e) => setFechaDocumento(e.target.value)}
                className="text-xs font-black text-slate-800 bg-transparent border-none outline-none cursor-pointer"
                title="Cambiar fecha para consultar o registrar"
              />
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => navegarDia(-1)}
                className="h-9 px-2.5 text-xs font-bold flex items-center gap-1 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-xl cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Día Anterior
              </button>
              <button
                type="button"
                onClick={() => navegarDia(0)}
                className="h-9 px-3 text-xs font-extrabold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl cursor-pointer"
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => navegarDia(1)}
                className="h-9 px-2.5 text-xs font-bold flex items-center gap-1 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-xl cursor-pointer"
              >
                Día Siguiente <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 text-[11px] font-black uppercase">
            🚛 Servicio: RUTA (Exclusivo)
          </span>
        </div>

        {/* MEDIDOR DE CAPACIDAD INSTALADA Y DISPONIBILIDAD EN PLANTA */}
        {capacidadTotalPlanta > 0 && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
            <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2">
              <span className="text-[11px] font-bold text-slate-500 uppercase">Capacidad Instalada ({tanquesActivos.length} tanques)</span>
              <span className="text-sm font-black text-slate-900 font-mono">{capacidadTotalPlanta.toLocaleString('es-VE')} L</span>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-bold">
                <span className="text-slate-500 uppercase">Ocupación Estimada</span>
                <span className={`font-black font-mono ${porcentajeOcupacionPlanta > 90 ? 'text-rose-600' : porcentajeOcupacionPlanta > 75 ? 'text-amber-600' : 'text-blue-700'}`}>
                  {volumenEnPlantaActual.toLocaleString('es-VE')} L ({porcentajeOcupacionPlanta}%)
                </span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${porcentajeOcupacionPlanta > 90 ? 'bg-rose-500' : porcentajeOcupacionPlanta > 75 ? 'bg-amber-500' : 'bg-blue-600'}`}
                  style={{ width: `${Math.min(100, porcentajeOcupacionPlanta)}%` }}
                />
              </div>
            </div>
            <div className={`flex items-center justify-between rounded-xl px-3.5 py-2 border ${litrosLibresPlanta < 3000 ? 'bg-rose-50 border-rose-200' : 'bg-emerald-50 border-emerald-200'}`}>
              <span className="text-[11px] font-bold text-slate-600 uppercase">Espacio Libre Hoy</span>
              <span className={`text-sm font-black font-mono ${litrosLibresPlanta < 3000 ? 'text-rose-700' : 'text-emerald-700'}`}>
                {litrosLibresPlanta.toLocaleString('es-VE')} L
              </span>
            </div>
          </div>
        )}
      </div>

      {/* AVISO DE CIERRE / BLOQUEO */}
      {!puedeModificar && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 flex items-center gap-3 text-amber-900 text-xs font-semibold print:hidden shadow-xs">
          <Lock className="w-5 h-5 text-amber-700 shrink-0" />
          <span>
            <strong>Registro Diario Cerrado:</strong> Este día tiene cierre confirmado oficial. Solo un Administrador puede modificar los valores.
          </span>
        </div>
      )}

      {/* 2. PASO 1: APERTURA DE TANQUES (MAÑANA) */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-blue-50/50 to-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-blue-600 text-white font-black text-xs flex items-center justify-center shadow-xs">
              1
            </span>
            <div>
              <h2 className="text-sm font-black text-slate-900 tracking-tight">
                Apertura de Tanques — Nivel Matutino
              </h2>
              <p className="text-[11px] font-medium text-slate-500">
                Se verifica el volumen en la mañana. Al confirmar, los litros hacia atrás quedan asegurados.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {controlTanques?.aperturaConfirmada ? (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-black rounded-xl">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Apertura Confirmada ({controlTanques.aperturaConfirmadaPorNombre || 'Supervisor'})</span>
              </div>
            ) : (
              puedeConfirmar && (
                <button
                  type="button"
                  onClick={handleConfirmarApertura}
                  disabled={confirmarAperturaMutation.isPending}
                  className="px-4 py-2 text-xs font-black flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-xs transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Confirmar Apertura</span>
                </button>
              )
            )}
          </div>
        </div>

        {/* INPUTS TANQUES INICIALES DINÁMICOS */}
        <div className="p-5">
          {tanquesActivos.length === 0 ? (
            <div className="text-center py-6 text-xs text-slate-500">
              No hay tanques activos configurados. Usa el botón <strong>Configurar Tanques</strong> para agregar tus tanques y capacidades.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {tanquesActivos.map((tanque) => {
                const valIni = Number(lecturasTanques[tanque.id]?.inicial || 0);
                const cap = Number(tanque.capacidadLitros || 0);
                const pct = cap > 0 ? Math.round((valIni / cap) * 100) : 0;
                const excedido = cap > 0 && valIni > cap;
                return (
                  <div
                    key={`init-${tanque.id}`}
                    className={`rounded-xl p-3 border transition-all ${
                      excedido
                        ? 'bg-rose-50/70 border-rose-400'
                        : 'bg-slate-50/80 border-slate-200 focus-within:border-blue-500 focus-within:bg-blue-50/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-0.5">
                      <span className="text-[11px] font-extrabold text-blue-900 uppercase tracking-wide truncate" title={tanque.nombre}>
                        {tanque.nombre}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-blue-100 text-blue-800">{tanque.tipoLeche}</span>
                        {aperturaBloqueada && <Lock className="w-3 h-3 text-slate-400" />}
                      </div>
                    </div>
                    <div className="text-[10px] font-semibold text-slate-500 mb-1">
                      Cap: {cap.toLocaleString('es-VE')} L {cap > 0 ? `· ${pct}%` : ''}
                    </div>
                    <div className="relative">
                      <input
                        type="number"
                        disabled={aperturaBloqueada || !puedeModificar}
                        value={valIni || ''}
                        onChange={(e) => {
                          const num = Number(e.target.value);
                          setLecturasTanques((prev) => ({
                            ...prev,
                            [tanque.id]: { inicial: num, final: prev[tanque.id]?.final || 0 },
                          }));
                          triggerAutoSave();
                        }}
                        placeholder="0"
                        className="w-full text-lg font-black text-slate-900 bg-transparent border-none outline-none font-mono disabled:opacity-80 pr-7"
                      />
                      <span className="absolute right-0 bottom-1 text-[10px] font-bold text-slate-400">Lts</span>
                    </div>
                    {cap > 0 && (
                      <div className="mt-1.5 w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${excedido ? 'bg-rose-600' : pct > 85 ? 'bg-amber-500' : 'bg-blue-500'}`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between text-xs">
            <span className="font-semibold text-slate-500">
              {aperturaBloqueada
                ? '🔒 Nivel inicial asegurado. No se permite modificar para mantener integridad histórica.'
                : '💡 Ingrese la medición matutina y presione "Confirmar Apertura" para asegurar los litros.'}
            </span>
            <div className="text-right">
              <span className="text-slate-500 font-semibold uppercase text-[11px] mr-2">Total Inicial en Tanques:</span>
              <span className="text-base font-black text-blue-900 font-mono">
                {totalTanquesIniciales.toLocaleString('es-VE')} <small className="text-xs">Lts</small>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 3. PASO 2: TABLA DE ENTRADAS Y SALIDAS (SERVICIO TIPO 1 - RUTA) */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-emerald-50/40 via-white to-rose-50/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-emerald-600 text-white font-black text-xs flex items-center justify-center shadow-xs">
              2
            </span>
            <div>
              <h2 className="text-sm font-black text-slate-900 tracking-tight">
                Movimientos del Día — Servicio Tipo 1 (Ruta)
              </h2>
              <p className="text-[11px] font-medium text-slate-500">
                Llenado automático con Entradas (Descargas en Silos) y Salidas (Despachos desde Tanques)
              </p>
            </div>
          </div>

          {/* RESUMEN RÁPIDO DE ENTRADAS Y SALIDAS */}
          <div className="flex items-center gap-4 text-xs">
            <div className="flex items-center gap-1.5 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-lg">
              <span className="text-xs">🟢 ⬇️</span>
              <span className="text-slate-600 font-bold">Entradas:</span>
              <strong className="text-emerald-700 font-black font-mono">
                +{totalEntradasTabla.toLocaleString('es-VE')} Lts
              </strong>
            </div>

            <div className="flex items-center gap-1.5 bg-rose-50 border border-rose-200 px-3 py-1 rounded-lg">
              <span className="text-xs">🔴 ⬆️</span>
              <span className="text-slate-600 font-bold">Salidas:</span>
              <strong className="text-rose-700 font-black font-mono">
                -{totalSalidasTabla.toLocaleString('es-VE')} Lts
              </strong>
            </div>
          </div>
        </div>

        {/* FILTROS RÁPIDOS + DESGLOSE POR TIPO DE LECHE + TABLA <DataTable /> */}
        <div className="p-5 space-y-4">
          <div className="print:hidden flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['TODOS', 'ENTRADA', 'SALIDA'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setFiltroMov(m)}
                  className={`px-3 py-1 rounded-lg text-xs font-extrabold border cursor-pointer transition-colors ${
                    filtroMov === m
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {m === 'TODOS' ? 'Todos' : m === 'ENTRADA' ? '🟢 Entradas' : '🔴 Salidas'}
                </button>
              ))}
              <span className="mx-1 text-slate-300">|</span>
              {(['TODOS', 'VACA', ...(hasBufala ? (['BUFALA'] as const) : []), 'ACIDA'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setFiltroTipoLeche(t)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                    filtroTipoLeche === t
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {t === 'TODOS' ? 'Toda Leche' : t === 'VACA' ? '🐄 Vaca' : t === 'BUFALA' ? '🐃 Búfala' : '⚠️ Ácida'}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
              <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
                Vaca: +{resumenPorLeche.entVaca.toLocaleString('es-VE')} / -{resumenPorLeche.salVaca.toLocaleString('es-VE')} L
              </span>
              {hasBufala && (resumenPorLeche.entBufala > 0 || resumenPorLeche.salBufala > 0) && (
                <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">
                  Búfala: +{resumenPorLeche.entBufala.toLocaleString('es-VE')} / -{resumenPorLeche.salBufala.toLocaleString('es-VE')} L
                </span>
              )}
              {(resumenPorLeche.entAcida > 0 || resumenPorLeche.salAcida > 0) && (
                <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200">
                  Ácida: +{resumenPorLeche.entAcida.toLocaleString('es-VE')} / -{resumenPorLeche.salAcida.toLocaleString('es-VE')} L
                </span>
              )}
            </div>
          </div>

          <DataTable
            data={filasFiltradas}
            columns={columns}
            isLoading={isLoading}
            fixedLayout
            searchPlaceholder="Buscar por chofer, planta o tipo..."
            exportFileName={`movimientos-tanques-ruta-${fechaDocumento}`}
            pageSizeDefault={10}
            emptyMessage="No hay movimientos registrados para esta fecha. Las descargas de choferes en Receptoría y despachos de cisterna aparecerán automáticamente."
          />
        </div>
      </div>

      {/* 4. PASO 3: CIERRE DE TANQUES (TARDE/NOCHE) Y CONCILIACIÓN */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-gradient-to-r from-slate-50/50 to-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-slate-900 text-white font-black text-xs flex items-center justify-center shadow-xs">
              3
            </span>
            <div>
              <h2 className="text-sm font-black text-slate-900 tracking-tight">
                Cierre de Tanques — Conciliación y Bloqueo Diario
              </h2>
              <p className="text-[11px] font-medium text-slate-500">
                Nivel físico final medido en la tarde/noche vs cálculo teórico (por si hubo fallo al medir o contar)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {controlTanques?.cierreConfirmado ? (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 border border-slate-300 text-slate-800 text-xs font-black rounded-xl">
                <Lock className="w-4 h-4 text-slate-600" />
                <span>Cierre Confirmado ({controlTanques.cierreConfirmadoPorNombre || 'Supervisor'})</span>
              </div>
            ) : (
              puedeConfirmar && (
                <button
                  type="button"
                  onClick={handleConfirmarCierre}
                  disabled={confirmarCierreMutation.isPending}
                  className="px-4 py-2 text-xs font-black flex items-center gap-1.5 bg-red-600 hover:bg-red-700 text-white rounded-xl shadow-xs transition-colors cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Confirmar Cierre Diario</span>
                </button>
              )
            )}
          </div>
        </div>

        {/* INPUTS TANQUES FINALES DINÁMICOS */}
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {tanquesActivos.map((tanque) => {
              const valFin = Number(lecturasTanques[tanque.id]?.final || 0);
              const cap = Number(tanque.capacidadLitros || 0);
              const pct = cap > 0 ? Math.round((valFin / cap) * 100) : 0;
              const excedido = cap > 0 && valFin > cap;
              return (
                <div
                  key={`final-${tanque.id}`}
                  className={`rounded-xl p-3 border transition-all ${
                    excedido
                      ? 'bg-rose-50/70 border-rose-400'
                      : 'bg-slate-50/80 border-slate-200 focus-within:border-emerald-500 focus-within:bg-emerald-50/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-0.5">
                    <span className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wide truncate" title={tanque.nombre}>
                      {tanque.nombre} Final
                    </span>
                    {!puedeModificar && <Lock className="w-3 h-3 text-slate-400 shrink-0" />}
                  </div>
                  <div className="text-[10px] font-semibold text-slate-500 mb-1">
                    Cap: {cap.toLocaleString('es-VE')} L {cap > 0 ? `· ${pct}%` : ''}
                  </div>
                  <div className="relative">
                    <input
                      type="number"
                      disabled={!puedeModificar}
                      value={valFin || ''}
                      onChange={(e) => {
                        const num = Number(e.target.value);
                        setLecturasTanques((prev) => ({
                          ...prev,
                          [tanque.id]: { inicial: prev[tanque.id]?.inicial || 0, final: num },
                        }));
                        triggerAutoSave();
                      }}
                      placeholder="0"
                      className="w-full text-lg font-black text-slate-900 bg-transparent border-none outline-none font-mono disabled:opacity-80 pr-7"
                    />
                    <span className="absolute right-0 bottom-1 text-[10px] font-bold text-slate-400">Lts</span>
                  </div>
                  {cap > 0 && (
                    <div className="mt-1.5 w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${excedido ? 'bg-rose-600' : pct > 85 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* TARJETA COMPARATIVA: TEÓRICO VS FÍSICO */}
          <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
            {/* 1. Cálculo Teórico */}
            <div className="space-y-1">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wide block">
                Volumen Teórico Esperado
              </span>
              <div className="text-xl font-black text-slate-900 font-mono">
                {volumenTeoricoFinal.toLocaleString('es-VE')} <small className="text-xs">Lts</small>
              </div>
              <span className="text-[10px] text-slate-500 block">
                {totalTanquesIniciales.toLocaleString()} (Ini) + {totalEntradasTabla.toLocaleString()} (Ent) - {totalSalidasTabla.toLocaleString()} (Sal)
              </span>
            </div>

            {/* 2. Medición Física */}
            <div className="space-y-1">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wide block">
                Total Físico Medido en Tanques
              </span>
              <div className="text-xl font-black text-blue-900 font-mono">
                {totalTanquesFinales.toLocaleString('es-VE')} <small className="text-xs">Lts</small>
              </div>
              <span className="text-[10px] text-slate-500 block">
                Suma aforo vespertino ({tanquesActivos.length} tanques activos)
              </span>
            </div>

            {/* 3. Diferencia / Variación */}
            <div className="space-y-1 bg-white p-3 rounded-lg border border-slate-200">
              <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wide block">
                Diferencia / Fallo al Contar
              </span>
              <div
                className={`text-xl font-black font-mono ${
                  mermaSilo > 0 ? 'text-emerald-600' : mermaSilo < 0 ? 'text-rose-600' : 'text-slate-800'
                }`}
              >
                {mermaSilo > 0 ? '+' : ''}{mermaSilo.toLocaleString('es-VE')} <small className="text-xs">Lts</small>
              </div>
              <span className="text-[10px] text-slate-500 font-semibold block">
                Variación: {porcentajeVariacion.toFixed(2)}% ({mermaSilo >= 0 ? 'Sobrante' : 'Faltante / Merma'})
              </span>
            </div>
          </div>

          <div className="text-right text-[11px] font-semibold text-slate-500">
            {controlTanques?.cierreConfirmadoPorNombre && (
              <span>
                Cierre verificado oficialmente por: <strong>{controlTanques.cierreConfirmadoPorNombre}</strong> el{' '}
                {new Date(controlTanques.cierreConfirmadoAt || '').toLocaleDateString('es-VE')}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* MODAL CRUD: CONFIGURAR TANQUES Y CAPACIDADES */}
      {modalConfigTanques && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 print:hidden">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <Settings className="w-4 h-4 text-blue-600" />
                  Configurar Tanques y Capacidades de Planta
                </h3>
                <p className="text-[11px] text-slate-500">
                  Agrega, renombra, ajusta la capacidad en litros o desactiva los tanques de tu receptoría.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalConfigTanques(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              {/* Formulario Agregar / Editar Tanque */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!formTanque.nombre.trim()) {
                    toast.error('Ingrese el nombre del tanque');
                    return;
                  }
                  if (Number(formTanque.capacidadLitros) <= 0) {
                    toast.error('La capacidad debe ser mayor a 0 litros');
                    return;
                  }
                  guardarTanqueMutation.mutate(formTanque);
                }}
                className="bg-blue-50/50 border border-blue-200 rounded-xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-blue-900 uppercase">
                    {tanqueEditId ? 'Editar Tanque Seleccionado' : 'Agregar Nuevo Tanque'}
                  </span>
                  {tanqueEditId && (
                    <button
                      type="button"
                      onClick={() => {
                        setTanqueEditId(null);
                        setFormTanque({
                          nombre: '',
                          capacidadLitros: 10000,
                          tipoLeche: 'VACA',
                          orden: (tanquesCatalogo.length || 0) + 1,
                          activo: true,
                          observaciones: '',
                        });
                      }}
                      className="text-[11px] font-bold text-slate-600 hover:text-slate-900 underline"
                    >
                      Cancelar edición
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="sm:col-span-2">
                    <label className="block font-bold text-slate-700 mb-1">Nombre del Tanque *</label>
                    <input
                      type="text"
                      required
                      placeholder="Ej. Tanque Frío 1, Silo Principal..."
                      value={formTanque.nombre}
                      onChange={(e) => setFormTanque((p) => ({ ...p, nombre: e.target.value }))}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Capacidad (Lts) *</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={formTanque.capacidadLitros || ''}
                      onChange={(e) => setFormTanque((p) => ({ ...p, capacidadLitros: Number(e.target.value) }))}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-bold font-mono text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Tipo Leche</label>
                    <SearchableSelect
                      value={formTanque.tipoLeche}
                      onChange={(v) => setFormTanque((p) => ({ ...p, tipoLeche: String(v || 'VACA') }))}
                      options={
                        hasBufala
                          ? [
                              { value: 'VACA', label: 'Vaca' },
                              { value: 'BUFALA', label: 'Búfala' },
                              { value: 'MIXTO', label: 'Mixto' },
                            ]
                          : [
                              { value: 'VACA', label: 'Vaca' },
                              { value: 'MIXTO', label: 'Mixto' },
                            ]
                      }
                      allowClear={false}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-4 text-xs">
                    <div className="flex items-center gap-1.5">
                      <label className="font-bold text-slate-600">Orden:</label>
                      <input
                        type="number"
                        min={1}
                        value={formTanque.orden || 1}
                        onChange={(e) => setFormTanque((p) => ({ ...p, orden: Number(e.target.value) || 1 }))}
                        className="w-16 h-8 px-2 rounded-lg border border-slate-300 bg-white font-bold text-slate-800"
                      />
                    </div>
                    <label className="flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formTanque.activo}
                        onChange={(e) => setFormTanque((p) => ({ ...p, activo: e.target.checked }))}
                        className="w-3.5 h-3.5 accent-blue-600"
                      />
                      Activo
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={guardarTanqueMutation.isPending}
                    className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {guardarTanqueMutation.isPending ? 'Guardando...' : tanqueEditId ? 'Actualizar Tanque' : 'Agregar Tanque'}
                  </button>
                </div>
              </form>

              {/* Lista de Tanques Configurados */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-black text-slate-700 uppercase">
                    Tanques Registrados ({tanquesCatalogo.length})
                  </span>
                  <span className="font-bold text-blue-700 font-mono">
                    Capacidad Activa Total: {capacidadTotalPlanta.toLocaleString('es-VE')} Lts
                  </span>
                </div>

                {loadingTanques ? (
                  <div className="text-center py-4 text-xs text-slate-500">Cargando tanques...</div>
                ) : tanquesCatalogo.length === 0 ? (
                  <div className="text-center py-4 text-xs text-slate-500 border border-dashed rounded-xl">
                    Aún no hay tanques creados.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {tanquesCatalogo.map((t) => (
                      <div key={t.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white hover:bg-slate-50">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-mono text-slate-400">#{t.orden}</span>
                            <span className={`text-xs font-extrabold ${t.activo ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                              {t.nombre}
                            </span>
                            <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-blue-50 text-blue-800 border border-blue-200">
                              {t.tipoLeche}
                            </span>
                            {!t.activo && (
                              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-slate-100 text-slate-500">
                                Inactivo
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-semibold text-slate-500 mt-0.5">
                            Capacidad: <strong className="text-slate-800 font-mono">{Number(t.capacidadLitros).toLocaleString('es-VE')} Lts</strong>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setTanqueEditId(t.id);
                              setFormTanque({
                                nombre: t.nombre,
                                capacidadLitros: t.capacidadLitros,
                                tipoLeche: t.tipoLeche || 'VACA',
                                orden: t.orden || 1,
                                activo: t.activo,
                                observaciones: t.observaciones || '',
                              });
                            }}
                            className="p-1.5 rounded-lg text-indigo-600 hover:bg-indigo-50"
                            title="Editar tanque"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await Swal.fire({
                                title: `¿Eliminar "${t.nombre}"?`,
                                text: 'Los cierres históricos previos conservarán sus totales guardados.',
                                icon: 'warning',
                                showCancelButton: true,
                                confirmButtonText: 'Sí, eliminar',
                                cancelButtonText: 'Cancelar',
                                confirmButtonColor: '#dc2626',
                              });
                              if (res.isConfirmed) {
                                eliminarTanqueMutation.mutate(t.id);
                              }
                            }}
                            className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                            title="Eliminar tanque"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ControlTanquesPage;
