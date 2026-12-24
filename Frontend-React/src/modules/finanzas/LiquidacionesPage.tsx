import React, { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import Swal from 'sweetalert2';
import {
  descargarElementoComoPng,
  descargarElementoComoPdf,
  compartirReciboPorWhatsApp,
} from '@/lib/reciboExport';
import { finanzasApi } from '@/api/finanzas.api';
import { catalogosApi } from '@/api/catalogos.api';
import { sistemaApi } from '@/api/sistema.api';
import { useAuthStore } from '@/stores/authStore';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import { ReciboLiquidacionVisual, parseReciboConfig } from '@/components/common/ReciboLiquidacionVisual';
import type { PreliquidacionFincaDto, CicloSemanalDto, DetalleDiarioLiquidacionDto } from '@/types';

export const LiquidacionesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const { canEdit } = useModulePermissions('LIQUIDACIONES');
  const { data: empresaConfig } = useQuery({
    queryKey: ['empresa-config'],
    queryFn: () => catalogosApi.getEmpresaConfig(),
    staleTime: 1000 * 60 * 10,
  });
  const empresaNombre = empresaConfig?.nombreEmpresa || (empresaConfig as any)?.nombre || user?.empresaNombre || 'Sistema de Transporte';
  const empresaRif = empresaConfig?.rif || (empresaConfig as any)?.Rif || '';
  const reciboConfig = useMemo(
    () => parseReciboConfig((empresaConfig as any)?.reciboConfigJson || (empresaConfig as any)?.ReciboConfigJson),
    [empresaConfig]
  );

  const [cicloSeleccionadoId, setCicloSeleccionadoId] = useState<number | undefined>(undefined);
  const [modalPagar, setModalPagar] = useState(false);
  const [fincaPago, setFincaPago] = useState<PreliquidacionFincaDto | null>(null);
  const [referenciaPago, setReferenciaPago] = useState('');
  const [pagarVacaChecked, setPagarVacaChecked] = useState(true);
  const [pagarBufalaChecked, setPagarBufalaChecked] = useState(true);
  const [filtroEstado, setFiltroEstado] = useState<string>('TODOS');
  const [filtroBanco, setFiltroBanco] = useState<string>('TODOS');
  const [modoAgrupacion, setModoAgrupacion] = useState<'FINCA' | 'PROPIETARIO'>('FINCA');

  // Modal Comprobante Oficial / Recibo
  const [modalRecibo, setModalRecibo] = useState(false);
  const [fincaRecibo, setFincaRecibo] = useState<PreliquidacionFincaDto | null>(null);
  const [tabRecibo, setTabRecibo] = useState<'voucher' | 'whatsapp'>('voucher');
  const [exportandoRecibo, setExportandoRecibo] = useState<null | 'png' | 'pdf' | 'wa'>(null);

  const fincasIdsRecibo = useMemo(() => {
    if (!fincaRecibo) return [] as number[];
    const consolidadas = (fincaRecibo as any).fincasConsolidadas as PreliquidacionFincaDto[] | undefined;
    if (Array.isArray(consolidadas) && consolidadas.length > 0) {
      return consolidadas.map((f) => f.fincaId).filter(Boolean);
    }
    return fincaRecibo.fincaId ? [fincaRecibo.fincaId] : [];
  }, [fincaRecibo]);

  const { data: detalleDiarioRecibo = [], isFetching: cargandoDetalleRecibo } = useQuery<DetalleDiarioLiquidacionDto[]>({
    queryKey: ['detalle-diario-recibo', fincasIdsRecibo.join(','), cicloSeleccionadoId],
    enabled: modalRecibo && fincasIdsRecibo.length > 0,
    queryFn: async () => {
      if (fincasIdsRecibo.length === 1) {
        return finanzasApi.getDetalleDiarioPreliquidacion(fincasIdsRecibo[0], cicloSeleccionadoId);
      }
      const listas = await Promise.all(
        fincasIdsRecibo.map((id) => finanzasApi.getDetalleDiarioPreliquidacion(id, cicloSeleccionadoId))
      );
      const porFecha = new Map<string, DetalleDiarioLiquidacionDto>();
      listas.flat().forEach((item) => {
        const key = (item.fecha || '').split('T')[0];
        const prev = porFecha.get(key);
        if (!prev) {
          porFecha.set(key, { ...item });
        } else {
          prev.litrosVaca += item.litrosVaca;
          prev.litrosBufala += item.litrosBufala;
          prev.litrosAcida += item.litrosAcida;
          prev.subtotalVacaUSD = Number((prev.subtotalVacaUSD + item.subtotalVacaUSD).toFixed(2));
          prev.subtotalBufalaUSD = Number((prev.subtotalBufalaUSD + item.subtotalBufalaUSD).toFixed(2));
          prev.subtotalAcidaUSD = Number((prev.subtotalAcidaUSD + item.subtotalAcidaUSD).toFixed(2));
          prev.totalDiaUSD = Number((prev.totalDiaUSD + item.totalDiaUSD).toFixed(2));
        }
      });
      return Array.from(porFecha.values()).sort((a, b) => a.fecha.localeCompare(b.fecha));
    },
    staleTime: 60000,
  });

  const getNombreArchivoRecibo = () => {
    const nombreLimpio = (fincaRecibo?.fincaNombre || 'Recibo').replace(/[^a-zA-Z0-9_-]/g, '_');
    return `Recibo_${nombreLimpio}_Sem${cicloActivo?.numeroSemana || cicloActivo?.id || ''}`;
  };

  const descargarReciboPng = async () => {
    if (!fincaRecibo) return;
    try {
      setExportandoRecibo('png');
      await descargarElementoComoPng('areaImpresionReciboPago', getNombreArchivoRecibo());
      toast.success('Recibo guardado como imagen PNG.');
    } catch (err) {
      console.error('Error generando PNG del recibo:', err);
      toast.error('No se pudo generar la imagen del recibo.');
    } finally {
      setExportandoRecibo(null);
    }
  };

  const descargarReciboPdf = async () => {
    if (!fincaRecibo) return;
    try {
      setExportandoRecibo('pdf');
      await descargarElementoComoPdf(
        'areaImpresionReciboPago',
        getNombreArchivoRecibo(),
        reciboConfig.orientacion === 'horizontal'
      );
      toast.success('Recibo guardado como PDF.');
    } catch (err) {
      console.error('Error generando PDF del recibo:', err);
      toast.error('No se pudo generar el PDF del recibo.');
    } finally {
      setExportandoRecibo(null);
    }
  };

  const enviarReciboVisualWhatsApp = async () => {
    if (!fincaRecibo) return;
    if (tabRecibo !== 'voucher') {
      enviarWhatsAppDirecto(fincaRecibo);
      return;
    }
    try {
      setExportandoRecibo('wa');
      const texto = generarTextoWhatsApp(fincaRecibo);
      const rawPhone = (fincaRecibo.pagoMovil || '').replace(/\D/g, '');
      const phone = rawPhone.length === 11 && rawPhone.startsWith('0') ? `58${rawPhone.slice(1)}` : rawPhone;
      const whatsappUrl = phone
        ? `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(texto)}`
        : `https://api.whatsapp.com/send?text=${encodeURIComponent(texto)}`;

      const result = await compartirReciboPorWhatsApp({
        elementId: 'areaImpresionReciboPago',
        filenameBase: getNombreArchivoRecibo(),
        whatsappUrl,
        textoResumen: texto,
      });

      if (result === 'clipboard_and_whatsapp') {
        toast.success('Imagen del recibo copiada al portapapeles. En WhatsApp solo presiona Ctrl+V para enviarla.', {
          duration: 6000,
        });
      } else if (result === 'downloaded_and_whatsapp') {
        toast.success('Recibo descargado en PNG y WhatsApp abierto para adjuntarlo.', { duration: 5000 });
      }
    } catch (err) {
      console.error('Error compartiendo recibo por WhatsApp:', err);
      enviarWhatsAppDirecto(fincaRecibo);
    } finally {
      setExportandoRecibo(null);
    }
  };

  // Modal Actualizar Tasa BCV (Pendientes)
  const [modalActualizarBcv, setModalActualizarBcv] = useState(false);
  const [nuevaTasaBcvInput, setNuevaTasaBcvInput] = useState<string>('');
  const [actualizandoBcv, setActualizandoBcv] = useState(false);

  // Queries
  const { data: bcvHoyData } = useQuery<any>({
    queryKey: ['bcv-hoy'],
    queryFn: () => sistemaApi.getBcvHoy(),
    staleTime: 60000,
  });
  const tasaBcvActualHoy = Number(bcvHoyData?.tasaDolarBs || bcvHoyData?.tasa || 0);
  const { data: ciclos = [] } = useQuery<CicloSemanalDto[]>({
    queryKey: ['ciclos-semanas'],
    queryFn: () => finanzasApi.getCiclos(),
  });

  // Ciclos operativos disponibles para liquidación (solo actuales y anteriores, excluyendo semanas futuras/programadas)
  const ciclosOrdenados = useMemo(() => {
    const hoy = new Date();
    const hoyLocal = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    return [...ciclos]
      .filter((c) => {
        const est = String(c.estado || (c as any).Estado || '').toUpperCase().trim();
        if (est === 'PROGRAMADO' || est === 'FUTURO' || est === 'PROGRAMADA' || est === 'FUTURA') return false;
        const fIni = c.fechaInicio ? String(c.fechaInicio).split('T')[0] : '';
        if (fIni && fIni > hoyLocal && est !== 'ABIERTO' && est !== 'ACTIVO') return false;
        return true;
      })
      .sort((a, b) => (b.id || 0) - (a.id || 0));
  }, [ciclos]);

  const cicloActivo = useMemo(() => {
    return (
      ciclosOrdenados.find((c) => c.id === cicloSeleccionadoId) ||
      ciclosOrdenados.find(
        (c) =>
          c.estado?.toUpperCase() === 'ABIERTO' ||
          c.estado?.toUpperCase() === 'ACTIVO' ||
          (c as any).Estado === 'ABIERTO' ||
          (c as any).Estado === 'ACTIVO'
      ) ||
      ciclosOrdenados[0]
    );
  }, [ciclosOrdenados, cicloSeleccionadoId]);

  const { data: preliquidacion = [], isLoading } = useQuery<PreliquidacionFincaDto[]>({
    queryKey: ['preliquidacion', cicloSeleccionadoId || cicloActivo?.id],
    queryFn: () => finanzasApi.getPreliquidacion(cicloSeleccionadoId || cicloActivo?.id),
    enabled: !!(cicloSeleccionadoId || cicloActivo?.id),
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchInterval: 30000,
    refetchIntervalInBackground: false,
  });

  // Mutación Pago
  const pagarMutation = useMutation({
    mutationFn: (dto: { fincaId: number; cicloId: number; referenciaPago: string; montoUSD: number; montoBs: number; tasaBCV: number; tipoLeche?: string }) =>
      finanzasApi.pagarPreliquidacion(dto),
    onSuccess: (data) => {
      toast.success(data.message || 'Pago registrado exitosamente');
      queryClient.invalidateQueries({ queryKey: ['preliquidacion'] });
      queryClient.invalidateQueries({ queryKey: ['adelantos'] });
      setModalPagar(false);
      setReferenciaPago('');
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al registrar pago');
    },
  });

  // Mutación Revertir Pago (1:1 V2_3_11_26)
  const revertirMutation = useMutation({
    mutationFn: (dto: { fincaId: number; cicloId: number; observacion?: string; tipoLeche?: string }) =>
      finanzasApi.revertirPagoPreliquidacion(dto),
    onSuccess: (data) => {
      toast.success(data.mensaje || data.message || 'Pago revertido exitosamente');
      queryClient.invalidateQueries({ queryKey: ['preliquidacion'] });
      queryClient.invalidateQueries({ queryKey: ['adelantos'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.mensaje || err.response?.data?.message || 'Error al revertir pago');
    },
  });

  const handleRevertirPago = async (row: PreliquidacionFincaDto, tipoLecheForzado?: string) => {
    if (!canEdit) return;
    const fincasARevertir: PreliquidacionFincaDto[] =
      Array.isArray((row as any)._fincasAgrupadas) && (row as any)._fincasAgrupadas.length > 0
        ? (row as any)._fincasAgrupadas.filter((f: PreliquidacionFincaDto) => f.pagado || f.esPagadoParcial)
        : [row];

    const tieneDosLechesPagadas =
      !tipoLecheForzado &&
      fincasARevertir.length <= 1 &&
      (row.totalLitrosVaca || 0) + (row.totalLitrosAcidos || 0) > 0 &&
      (row.totalLitrosBufala || 0) > 0 &&
      row.esPagadoVaca &&
      row.esPagadoBufala;

    let tipoARevertir: string | undefined = tipoLecheForzado;

    if (tieneDosLechesPagadas) {
      const choice = await Swal.fire({
        title: '¿Qué pago deseas revertir?',
        html: `<strong>${row.fincaNombre}</strong> tiene pagos de <b>Vaca</b> y <b>Búfala</b>.<br/><small>Si reviertes Vaca o Ambos, los adelantos descontados volverán a pendiente.</small>`,
        icon: 'warning',
        input: 'radio',
        inputOptions: {
          AMBOS: 'Revertir AMBOS (Vaca + Búfala)',
          VACA: 'Revertir solo Leche de VACA',
          BUFALA: 'Revertir solo Leche de BÚFALA',
        },
        inputValue: 'AMBOS',
        showCancelButton: true,
        confirmButtonText: 'Sí, Revertir',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#f59e0b',
        cancelButtonColor: '#64748b',
      });
      if (!choice.isConfirmed) return;
      tipoARevertir = choice.value === 'AMBOS' ? undefined : choice.value;
    } else {
      const etiquetaTipo = tipoLecheForzado ? ` (${tipoLecheForzado})` : '';
      const confirm = await Swal.fire({
        title: '¿Revertir Pago?',
        html: `Se revertirá el pago de <strong>${row.fincaNombre}${etiquetaTipo}</strong>${fincasARevertir.length > 1 ? ` (${fincasARevertir.length} fincas)` : ''}${tipoLecheForzado === 'BUFALA' ? '.' : ' y la cuota de adelanto volverá a estar pendiente.'}`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Sí, Revertir Pago',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#f59e0b',
        cancelButtonColor: '#64748b',
      });
      if (!confirm.isConfirmed) return;
    }

    const cicloId = cicloSeleccionadoId || cicloActivo?.id || 0;
    if (fincasARevertir.length <= 1) {
      revertirMutation.mutate({
        fincaId: (fincasARevertir[0] || row).fincaId,
        cicloId,
        tipoLeche: tipoARevertir,
      });
      return;
    }
    try {
      for (const f of fincasARevertir) {
        await finanzasApi.revertirPagoPreliquidacion({ fincaId: f.fincaId, cicloId, tipoLeche: tipoARevertir });
      }
      toast.success(`Se revirtieron ${fincasARevertir.length} pagos consolidados exitosamente`);
      queryClient.invalidateQueries({ queryKey: ['preliquidacion'] });
      queryClient.invalidateQueries({ queryKey: ['adelantos'] });
    } catch (err: any) {
      toast.error(err.response?.data?.mensaje || err.response?.data?.message || 'Error al revertir pagos consolidados');
    }
  };

  // Bancos únicos para filtro
  const listaBancos = useMemo(() => {
    const setBancos = new Set<string>();
    preliquidacion.forEach((p) => {
      if (p.bancoNombre && p.bancoNombre.trim()) {
        setBancos.add(p.bancoNombre.trim().toUpperCase());
      }
    });
    return Array.from(setBancos).sort();
  }, [preliquidacion]);

  // Desglose real de Pagado vs Por Pagar por finca (soporta pagos parciales Vaca / Búfala en fincas Duales como Samanes)
  const calcularPagadoYPendienteFinca = (p: PreliquidacionFincaDto) => {
    const netoTotalUSD = Number(p.totalNetoUSD || 0);
    const netoTotalBs = Number(p.totalNetoBs || 0);
    const esPagadoTotal = Boolean(p.pagado) && !Boolean(p.esPagadoParcial);

    if (esPagadoTotal) {
      return { pagadoUSD: netoTotalUSD, pagadoBs: netoTotalBs, pendienteUSD: 0, pendienteBs: 0 };
    }

    const vPagada = Boolean(p.esPagadoVaca);
    const bPagada = Boolean(p.esPagadoBufala);
    const esParcial = Boolean(p.esPagadoParcial) || vPagada || bPagada;

    if (esParcial) {
      const brutoVaca = Number(p.totalVacaUSD || 0);
      const brutoBufala = Number(p.totalBufalaUSD || 0);
      const adelanto = Number(p.totalAdelantosUSD || 0);
      // Regla de negocio: los adelantos/cuotas se descuentan sobre Vaca
      const netoVaca = Math.max(0, brutoVaca - adelanto);
      const netoBufala = Math.max(0, brutoBufala);

      const pagadoCalcUSD = (vPagada ? netoVaca : 0) + (bPagada ? netoBufala : 0);
      const pagadoFincaUSD = Math.min(netoTotalUSD, Math.max(0, Math.round(pagadoCalcUSD * 100) / 100));
      const pendienteFincaUSD = Math.max(0, Math.round((netoTotalUSD - pagadoFincaUSD) * 100) / 100);

      const tasa = Number(p.tasaBCV || (netoTotalUSD > 0 ? netoTotalBs / netoTotalUSD : 0));
      const pagadoFincaBs = tasa > 0
        ? Math.min(netoTotalBs, Math.max(0, Math.round(pagadoFincaUSD * tasa * 100) / 100))
        : (netoTotalUSD > 0 ? Math.round((netoTotalBs * (pagadoFincaUSD / netoTotalUSD)) * 100) / 100 : 0);
      const pendienteFincaBs = Math.max(0, Math.round((netoTotalBs - pagadoFincaBs) * 100) / 100);

      return {
        pagadoUSD: pagadoFincaUSD,
        pagadoBs: pagadoFincaBs,
        pendienteUSD: pendienteFincaUSD,
        pendienteBs: pendienteFincaBs,
      };
    }

    return { pagadoUSD: 0, pagadoBs: 0, pendienteUSD: netoTotalUSD, pendienteBs: netoTotalBs };
  };

  // Métricas (incluyendo aportes parciales de Vaca / Búfala ya pagados en fincas Duales)
  const totalLitros = preliquidacion.reduce((acc, p) => acc + (p.totalLitros || 0), 0);
  const totalNetoUSD = preliquidacion.reduce((acc, p) => acc + (p.totalNetoUSD || 0), 0);
  const totalNetoBs = preliquidacion.reduce((acc, p) => acc + (p.totalNetoBs || 0), 0);

  const pagados = useMemo(() => preliquidacion.filter((p) => p.pagado && !p.esPagadoParcial), [preliquidacion]);
  const pendientes = useMemo(() => preliquidacion.filter((p) => !p.pagado || p.esPagadoParcial), [preliquidacion]);

  const { pagadoUSD, pagadoBs, pendienteUSD, pendienteBs } = useMemo(() => {
    let pUSD = 0;
    let pBs = 0;
    let pendUSD = 0;
    let pendBs = 0;
    preliquidacion.forEach((p) => {
      const m = calcularPagadoYPendienteFinca(p);
      pUSD += m.pagadoUSD;
      pBs += m.pagadoBs;
      pendUSD += m.pendienteUSD;
      pendBs += m.pendienteBs;
    });
    return {
      pagadoUSD: Math.round(pUSD * 100) / 100,
      pagadoBs: Math.round(pBs * 100) / 100,
      pendienteUSD: Math.round(pendUSD * 100) / 100,
      pendienteBs: Math.round(pendBs * 100) / 100,
    };
  }, [preliquidacion]);

  const totalPagados = pagados.length;
  const porcentajeProgreso =
    totalNetoUSD > 0
      ? Math.min(100, Math.round((pagadoUSD / totalNetoUSD) * 100))
      : preliquidacion.length > 0
        ? Math.round((totalPagados / preliquidacion.length) * 100)
        : 0;

  // Formato texto semana
  const semanaTextoFormateada = useMemo(() => {
    if (!cicloActivo) return 'Semana Operativa Activa';
    const fIni = cicloActivo.fechaInicio ? new Date(cicloActivo.fechaInicio).toLocaleDateString('es-VE') : '';
    const fFin = cicloActivo.fechaFin ? new Date(cicloActivo.fechaFin).toLocaleDateString('es-VE') : '';
    return `Semana #${cicloActivo.numeroSemana || cicloActivo.id} (${fIni} al ${fFin})`;
  }, [cicloActivo]);

  // Generador de texto formateado para WhatsApp
  const generarTextoWhatsApp = (row: PreliquidacionFincaDto) => {
    const tasaBcv = row.tasaBCV || cicloActivo?.tasaBCVCierre || 0;
    const fIni = cicloActivo?.fechaInicio ? new Date(cicloActivo.fechaInicio).toLocaleDateString('es-VE') : '';
    const fFin = cicloActivo?.fechaFin ? new Date(cicloActivo.fechaFin).toLocaleDateString('es-VE') : '';
    const semanaStr = cicloActivo ? `Semana #${cicloActivo.numeroSemana || cicloActivo.id} (${fIni} al ${fFin})` : 'Semana Operativa';

    let txt = `🥛 *DETALLE DE COMPRA DE LECHE* 🥛\n`;
    txt += `🏢 *${empresaNombre.toUpperCase()}*\n`;
    txt += `👤 *Productor:* ${row.propietarioNombre || 'Productor'}\n`;
    txt += `🏡 *Finca:* ${row.fincaNombre}\n`;
    txt += `📅 *${semanaStr}*\n`;
    txt += `💵 *Tasa BCV:* Bs. ${tasaBcv.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / $\n\n`;
    txt += `📊 *RESUMEN DE LECHE:*\n`;
    txt += `• *Total Litros:* ${(row.totalLitros || 0).toLocaleString('es-VE')} Lts\n`;
    txt += `• *Precio/Litro:* $${(row.precioLitroUSD || 0).toFixed(4)}\n`;
    txt += `• *Total Bruto:* $${(row.totalBrutoUSD || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} (Bs. ${((row.totalBrutoUSD || 0) * (tasaBcv || 1)).toLocaleString('es-VE', { minimumFractionDigits: 2 })})\n`;

    if (row.totalAdelantosUSD && row.totalAdelantosUSD > 0) {
      const adelantosBs = (row.totalAdelantosUSD || 0) * (tasaBcv || 1);
      txt += `\n💳 *DEDUCCIONES / ADELANTOS:*\n`;
      txt += `• (-) Adelantos/Préstamos: -$${row.totalAdelantosUSD.toLocaleString('en-US', { minimumFractionDigits: 2 })} USD (-Bs. ${adelantosBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })})\n`;
    }

    txt += `\n────────────────────────\n`;
    txt += `💰 *TOTAL NETO A PAGAR:*\n`;
    txt += `👉 *$${(row.totalNetoUSD || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} USD*\n`;
    txt += `👉 *Bs. ${(row.totalNetoBs || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 })}*\n`;
    txt += `────────────────────────\n`;

    if (row.bancoNombre || row.numeroCuenta || row.pagoMovil) {
      txt += `🏦 *DATOS BANCARIOS:*\n`;
      if (row.bancoNombre) txt += `• Banco: ${row.bancoNombre}\n`;
      if (row.numeroCuenta) txt += `• Cuenta: ${row.numeroCuenta}\n`;
      if (row.pagoMovil) txt += `• Pago Móvil: ${row.pagoMovil}\n`;
    }

    if (row.referenciaPago) {
      txt += `🔖 *Ref. Pago:* ${row.referenciaPago}\n`;
      txt += `✅ *Estado:* LIQUIDACIÓN PAGADA / CONFORME\n`;
    } else {
      txt += `⏳ *Estado:* PENDIENTE DE PAGO\n`;
    }

    txt += `\n_¡Muchas gracias por su valiosa producción y confianza!_`;
    return txt;
  };

  // Enviar directo a WhatsApp Web / App
  const enviarWhatsAppDirecto = (row: PreliquidacionFincaDto) => {
    const texto = generarTextoWhatsApp(row);
    let phone = (row.pagoMovil || (row as any).telefono || '').replace(/\D/g, '');
    if (phone.startsWith('0')) {
      phone = '58' + phone.substring(1);
    } else if (phone.length === 10) {
      phone = '58' + phone;
    }

    const url = phone.length >= 10
      ? `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(texto)}`
      : `https://api.whatsapp.com/send?text=${encodeURIComponent(texto)}`;

    window.open(url, '_blank');
  };

  // Copiar al portapapeles con confirmación visual
  const copiarTextoWhatsApp = async (row: PreliquidacionFincaDto) => {
    const texto = generarTextoWhatsApp(row);
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(texto);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = texto;
        textArea.style.position = 'fixed';
        textArea.style.left = '-999999px';
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        textArea.remove();
      }

      Swal.fire({
        icon: 'success',
        title: '¡Copiado para WhatsApp!',
        text: `La relación de compra de leche de ${row.fincaNombre} se copió con emojis al portapapeles.`,
        timer: 2000,
        showConfirmButton: false,
        toast: true,
        position: 'top-end',
      });
    } catch {
      toast.success('Relación copiada al portapapeles');
    }
  };

  // Menú de opciones de WhatsApp (Image 3 Redesign)
  const abrirMenuWhatsApp = (row: PreliquidacionFincaDto) => {
    const productor = (row.propietarioNombre || (row as any).propietario || (row as any).Propietario || '').trim() || row.fincaNombre;
    const brutoUSD = Number(row.totalBrutoUSD ?? (row as any).totalUSD ?? (row as any).TotalUSD ?? ((row.totalLitros || 0) * (row.precioLitroUSD || 0)));
    const adelantoUSD = Number(row.totalAdelantosUSD ?? (row as any).TotalAdelantosUSD ?? 0);
    const netoUSD = Number(row.totalNetoUSD !== undefined && row.totalNetoUSD !== null ? row.totalNetoUSD : Math.max(0, brutoUSD - adelantoUSD));
    const tasa = Number(row.tasaBCV || (row as any).tasaBcv || (row as any).TasaBcv || cicloActivo?.tasaBCVCierre || (brutoUSD > 0 && (row as any).totalBrutoBs ? ((row as any).totalBrutoBs / brutoUSD) : 1));
    const netoBs = Number(row.totalNetoBs || (row as any).TotalNetoBs || (netoUSD * tasa));

    Swal.fire({
      title: `<div style="display: flex; align-items: center; justify-content: center; gap: 8px;"><i class="fa-brands fa-whatsapp" style="color: #25d366; font-size: 28px;"></i> <span style="font-weight: 800; font-size: 20px; color: #1e293b;">WhatsApp - ${row.fincaNombre}</span></div>`,
      html: `
        <div style="text-align: left; font-size: 13.5px; color: #334155; padding: 6px 12px;">
          <div style="margin-bottom: 8px;">
            <strong style="color: #1e293b;">Productor:</strong> <span style="color: #475569;">${productor}</span>
          </div>
          <div style="margin-bottom: 12px;">
            <strong style="color: #1e293b;">Neto a Pagar:</strong> <span style="color: #059669; font-weight: 800;">$${netoUSD.toFixed(2)}</span> <span style="color: #b45309; font-weight: 700;">(Bs. ${netoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</span>
          </div>
          <p style="color: #64748b; font-size: 12.5px; margin: 0 0 6px 0;">
            Seleccione cómo desea enviar la relación de compra de leche:
          </p>
        </div>
      `,
      showCancelButton: true,
      showDenyButton: true,
      confirmButtonText: '<i class="fa-brands fa-whatsapp"></i> Abrir en WhatsApp',
      denyButtonText: '<i class="fa-regular fa-copy"></i> Copiar Texto con Emojis',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#22c55e',
      denyButtonColor: '#0284c7',
      cancelButtonColor: '#64748b',
    }).then((result) => {
      if (result.isConfirmed) {
        enviarWhatsAppDirecto(row);
      } else if (result.isDenied) {
        copiarTextoWhatsApp(row);
      }
    });
  };

  const handleActualizarTasaPendientes = () => {
    const tasaSugerida = tasaBcvActualHoy > 0 ? tasaBcvActualHoy : Number(preliquidacion[0]?.tasaBCV || 0);
    setNuevaTasaBcvInput(tasaSugerida > 0 ? tasaSugerida.toFixed(4) : '');
    setModalActualizarBcv(true);
  };

  const handleConfirmarActualizarTasaBcv = async (e: React.FormEvent) => {
    e.preventDefault();
    const tasaNum = Number(String(nuevaTasaBcvInput).replace(',', '.'));
    if (!tasaNum || tasaNum <= 0) {
      toast.warning('Ingresa una tasa BCV válida mayor a cero.');
      return;
    }
    setActualizandoBcv(true);
    try {
      const res = await finanzasApi.actualizarTasaPendientes(cicloSeleccionadoId || cicloActivo?.id || 0, tasaNum);
      toast.success(res.mensaje || res.message || 'Se actualizó la tasa BCV para las fincas pendientes.');
      queryClient.invalidateQueries({ queryKey: ['preliquidacion'] });
      queryClient.invalidateQueries({ queryKey: ['bcv-hoy'] });
      setModalActualizarBcv(false);
    } catch (err: any) {
      toast.error(err.response?.data?.mensaje || err.response?.data?.message || 'Error al actualizar tasa BCV');
    } finally {
      setActualizandoBcv(false);
    }
  };

  const preliquidacionVisual = useMemo(() => {
    const filtrados = preliquidacion.filter((p) => {
      if (filtroEstado === 'PENDIENTE' && p.pagado) return false;
      if (filtroEstado === 'PAGADO' && !p.pagado) return false;
      if (filtroBanco !== 'TODOS' && p.bancoNombre?.trim().toUpperCase() !== filtroBanco) return false;
      return true;
    });

    if (modoAgrupacion === 'FINCA') {
      return filtrados;
    }

    // Agrupación Consolidada por Productor
    const map = new Map<string, PreliquidacionFincaDto & { _fincasAgrupadas?: PreliquidacionFincaDto[] }>();
    filtrados.forEach((item) => {
      const key = item.propietarioNombre || 'Sin Productor';
      if (!map.has(key)) {
        map.set(key, {
          ...item,
          fincaNombre: `Consolidado (${item.fincaNombre})`,
          totalLitros: item.totalLitros,
          totalBrutoUSD: item.totalBrutoUSD,
          totalAdelantosUSD: item.totalAdelantosUSD,
          totalNetoUSD: item.totalNetoUSD,
          totalNetoBs: item.totalNetoBs,
          _fincasAgrupadas: [item],
        });
      } else {
        const exist = map.get(key)!;
        exist.fincaNombre = `${exist.fincaNombre}, ${item.fincaNombre}`;
        exist.totalLitros += item.totalLitros;
        exist.totalBrutoUSD += item.totalBrutoUSD;
        exist.totalAdelantosUSD += item.totalAdelantosUSD;
        exist.totalNetoUSD += item.totalNetoUSD;
        exist.totalNetoBs += item.totalNetoBs;
        exist.pagado = exist.pagado && item.pagado;
        exist._fincasAgrupadas = [...(exist._fincasAgrupadas || []), item];
      }
    });

    return Array.from(map.values());
  }, [preliquidacion, filtroEstado, filtroBanco, modoAgrupacion]);

  // Selección múltiple para Unificación de Pagos (1:1 con V2_3_11_26)
  const [fincasSeleccionadas, setFincasSeleccionadas] = useState<number[]>([]);
  const [procesandoLote, setProcesandoLote] = useState(false);

  const fincasPorProductor = useMemo(() => {
    const map: Record<string, PreliquidacionFincaDto[]> = {};
    preliquidacion.forEach((p) => {
      const key = (p.propietarioNombre || '').trim().toUpperCase();
      if (!key) return;
      if (!map[key]) map[key] = [];
      map[key].push(p);
    });
    return map;
  }, [preliquidacion]);

  const toggleFinca = (fincaId: number) => {
    setFincasSeleccionadas((prev) =>
      prev.includes(fincaId) ? prev.filter((id) => id !== fincaId) : [...prev, fincaId]
    );
  };

  const toggleTodos = (checked: boolean) => {
    if (checked) {
      const idsPendientes = preliquidacionVisual.filter((f) => !f.pagado).map((f) => f.fincaId);
      setFincasSeleccionadas(idsPendientes);
    } else {
      setFincasSeleccionadas([]);
    }
  };

  const seleccionarFincasDeProductor = (propietarioNombre: string) => {
    const key = (propietarioNombre || '').trim().toUpperCase();
    const fincas = fincasPorProductor[key] || [];
    const idsPendientes = fincas.filter((f) => !f.pagado).map((f) => f.fincaId);
    if (idsPendientes.length === 0) {
      toast.info(`Todas las fincas de ${propietarioNombre} ya se encuentran pagadas.`);
      return;
    }
    setFincasSeleccionadas((prev) => Array.from(new Set([...prev, ...idsPendientes])));
    toast.success(`Se seleccionaron ${idsPendientes.length} finca(s) de ${propietarioNombre}`);
  };

  const cancelarSeleccion = () => {
    setFincasSeleccionadas([]);
  };

  const fincasSeleccionadasObjetos = useMemo(() => {
    return preliquidacion.filter((f) => fincasSeleccionadas.includes(f.fincaId));
  }, [preliquidacion, fincasSeleccionadas]);

  const resumenSeleccion = useMemo(() => {
    let totalLitros = 0;
    let totalUSD = 0;
    let totalBrutoBs = 0;
    let totalAdelantosUSD = 0;
    let totalAdelantosBs = 0;

    fincasSeleccionadasObjetos.forEach((f) => {
      const bUSD = Number(f.totalBrutoUSD ?? (f as any).totalUSD ?? (f as any).TotalUSD ?? ((f.totalLitros || 0) * (f.precioLitroUSD || 0)));
      const adUSD = Number(f.totalAdelantosUSD ?? (f as any).TotalAdelantosUSD ?? 0);
      const tasa = Number(f.tasaBCV || (f as any).tasaBcv || cicloActivo?.tasaBCVCierre || (bUSD > 0 && (f as any).totalBrutoBs ? ((f as any).totalBrutoBs / bUSD) : 1));
      const bBs = Number((f as any).totalBrutoBs ?? (bUSD * tasa));
      const adBs = Number((f as any).totalAdelantosBs ?? (adUSD * tasa));

      totalLitros += f.totalLitros || 0;
      totalUSD += bUSD;
      totalBrutoBs += bBs;
      totalAdelantosUSD += adUSD;
      totalAdelantosBs += adBs;
    });

    const saldoNetoRealBs = totalBrutoBs - totalAdelantosBs;
    const esDeudorTotal = (totalAdelantosUSD > totalUSD + 0.01) || (saldoNetoRealBs < -0.01);
    const deudaRestanteUSD = esDeudorTotal ? Math.round((totalAdelantosUSD - totalUSD) * 100) / 100 : 0;
    const deudaRestanteBs = esDeudorTotal ? Math.round((totalAdelantosBs - totalBrutoBs) * 100) / 100 : 0;
    const totalNetoBs = Math.max(0, saldoNetoRealBs);
    const totalNetoUSD = Math.max(0, totalUSD - totalAdelantosUSD);

    return {
      totalLitros,
      totalUSD,
      totalBrutoBs,
      totalAdelantosUSD,
      totalAdelantosBs,
      totalNetoUSD,
      totalNetoBs,
      esDeudorTotal,
      deudaRestanteUSD,
      deudaRestanteBs,
    };
  }, [fincasSeleccionadasObjetos, cicloActivo]);

  const ejecutarPagoUnificado = async () => {
    if (fincasSeleccionadasObjetos.length === 0) return;

    const { value: referencia, isConfirmed } = await Swal.fire({
      title: '¿Confirmar Pago Unificado / Por Lote?',
      html: `
        <div style="text-align: left; font-size: 13px; line-height: 1.5; color: #cbd5e1;">
          <p style="margin-bottom: 8px;">Se registrará el pago para <strong>${fincasSeleccionadasObjetos.length} fincas</strong> seleccionadas:</p>
          <div style="background: rgba(255,255,255,0.06); padding: 10px; border-radius: 8px; margin-bottom: 10px; border: 1px solid #334155;">
            <div><strong>Fincas:</strong> ${fincasSeleccionadasObjetos.map((f) => f.fincaNombre).join(', ')}</div>
            <div><strong>Total Litros:</strong> ${resumenSeleccion.totalLitros.toLocaleString()} Lts</div>
            <div><strong>Total Bruto:</strong> $${resumenSeleccion.totalUSD.toFixed(2)}</div>
            <div><strong>Total Adelantos:</strong> -$${resumenSeleccion.totalAdelantosUSD.toFixed(2)}</div>
            <div style="font-size: 15px; font-weight: 800; color: #34d399; margin-top: 4px;">
              Total Neto a Pagar: Bs. ${resumenSeleccion.totalNetoBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })} ($${resumenSeleccion.totalNetoUSD.toFixed(2)} USD)
            </div>
          </div>
          <label style="display: block; font-weight: 700; color: #94a3b8; margin-bottom: 4px;">N° Referencia Bancaria (Opcional):</label>
        </div>
      `,
      input: 'text',
      inputPlaceholder: 'Ej: REF-9823412',
      showCancelButton: true,
      confirmButtonText: '<i class="fa-solid fa-credit-card"></i> Confirmar y Registrar Pagos',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#10b981',
      cancelButtonColor: '#64748b',
      background: '#1e293b',
      color: '#fff',
    });

    if (!isConfirmed) return;

    setProcesandoLote(true);
    let exitos = 0;
    try {
      const cicloId = cicloSeleccionadoId || cicloActivo?.id || 0;
      for (const f of fincasSeleccionadasObjetos) {
        await finanzasApi.pagarPreliquidacion({
          fincaId: f.fincaId,
          cicloId,
          referenciaPago: referencia || 'PAGO-LOTE-UNIFICADO',
          montoUSD: f.totalNetoUSD,
          montoBs: f.totalNetoBs,
          tasaBCV: f.tasaBCV || cicloActivo?.tasaBCVCierre || 0,
        });
        exitos++;
      }
      toast.success(`Se procesaron exitosamente ${exitos} pagos.`);
      setFincasSeleccionadas([]);
      queryClient.invalidateQueries({ queryKey: ['preliquidacion'] });
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Error al procesar pagos en lote');
    } finally {
      setProcesandoLote(false);
    }
  };

  // Columnas para DataTable (Master Rule #2)
  const columns: ColumnDef<PreliquidacionFincaDto>[] = [
    {
      header: (
        <div style={{ textAlign: 'center' }}>
          <input
            type="checkbox"
            checked={
              preliquidacionVisual.filter((f) => !f.pagado).length > 0 &&
              preliquidacionVisual.filter((f) => !f.pagado).every((f) => fincasSeleccionadas.includes(f.fincaId))
            }
            onChange={(e) => toggleTodos(e.target.checked)}
            title="Seleccionar todas las fincas pendientes para unificar"
            style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#2563eb' }}
          />
        </div>
      ),
      width: '44px',
      cell: (row) => (
        <div style={{ textAlign: 'center' }}>
          <input
            type="checkbox"
            checked={fincasSeleccionadas.includes(row.fincaId)}
            disabled={row.pagado}
            onChange={() => toggleFinca(row.fincaId)}
            title={row.pagado ? 'Finca ya pagada' : 'Seleccionar para unificar o pagar en lote'}
            style={{
              width: '18px',
              height: '18px',
              cursor: row.pagado ? 'not-allowed' : 'pointer',
              accentColor: '#2563eb',
              opacity: row.pagado ? 0.35 : 1,
            }}
          />
        </div>
      ),
    },
    {
      header: 'FINCA / PRODUCTOR',
      accessorKey: 'fincaNombre',
      sortable: true,
      cell: (row) => {
        const propKey = (row.propietarioNombre || '').trim().toUpperCase();
        const fincasProp = propKey ? fincasPorProductor[propKey] || [] : [];
        const tieneVarias = fincasProp.length > 1;

        return (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 800, color: '#0f172a', fontSize: '13px' }}>{row.fincaNombre}</span>
              {row.trabajaAmbosServicios && (
                <span style={{ fontSize: '9.5px', fontWeight: 800, padding: '1px 6px', borderRadius: '999px', background: '#f3e8ff', color: '#7e22ce', border: '1px solid #d8b4fe' }}>
                  RUTA + TRANSP.
                </span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '1px' }}>
              <span style={{ fontSize: '11px', color: '#0284c7', fontFamily: 'monospace', fontWeight: 700 }}>
                {row.fincaCodigo ? `#${row.fincaCodigo}` : `ID #${row.fincaId}`}
              </span>
              <span style={{ fontSize: '11.5px', color: '#475569', fontWeight: 600 }}>
                <i className="fa-regular fa-user" style={{ color: '#64748b', marginRight: '3px' }}></i>
                {row.propietarioNombre}
              </span>
            </div>
            {(row.totalLitrosVaca || 0) > 0 && (row.totalLitrosBufala || 0) > 0 && (
              <div style={{ fontSize: '10.5px', color: '#475569', marginTop: '2px', fontFamily: 'monospace' }}>
                Vaca: <strong>{(row.totalLitrosVaca || 0).toLocaleString()}L</strong> • Búfala: <strong>{(row.totalLitrosBufala || 0).toLocaleString()}L</strong>
              </div>
            )}
            {tieneVarias && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  seleccionarFincasDeProductor(row.propietarioNombre);
                }}
                className="btn btn-sm"
                style={{
                  marginTop: '4px',
                  padding: '2px 7px',
                  fontSize: '10.5px',
                  fontWeight: 800,
                  background: '#eff6ff',
                  color: '#2563eb',
                  border: '1.5px solid #bfdbfe',
                  borderRadius: '5px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
                title="Seleccionar todas las fincas de este productor para unificar pago"
              >
                <i className="fa-solid fa-link"></i> Unir Pagos ({fincasProp.length} Fincas)
              </button>
            )}
          </div>
        );
      },
    },
    {
      header: 'LITROS TOTALES',
      accessorKey: 'totalLitros',
      sortable: true,
      cell: (row) => (
        <span style={{ fontWeight: 800, color: '#0284c7', fontSize: '13.5px', fontFamily: 'monospace' }}>
          {(row.totalLitros || 0).toLocaleString()} <small style={{ color: '#64748b' }}>Lts</small>
        </span>
      ),
    },
    {
      header: 'PRECIO ($/L)',
      accessorKey: 'precioLitroUSD',
      cell: (row) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontFamily: 'monospace' }}>
          <span style={{ fontWeight: 700, color: '#475569', fontSize: '12.5px' }}>
            {row.trabajaAmbosServicios ? 'Ruta: ' : ''}${(row.precioLitroUSD || 0).toFixed(4)}
          </span>
          {(row.totalLitrosBufala || 0) > 0 && (
            <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#0369a1' }}>
              Búf: ${(row.precioLitroBufalaUSD || 0).toFixed(4)}
            </span>
          )}
          {row.trabajaAmbosServicios && (row.precioTransporteLitroUSD || 0) > 0 && (
            <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#7e22ce' }}>
              Transp: ${(row.precioTransporteLitroUSD || 0).toFixed(4)} (${(row.totalTransporteUSD || 0).toFixed(2)})
            </span>
          )}
        </div>
      ),
    },
    {
      header: 'TOTAL BRUTO ($)',
      accessorKey: 'totalBrutoUSD',
      cell: (row) => (
        <span style={{ fontWeight: 700, color: '#334155', fontFamily: 'monospace' }}>
          ${(row.totalBrutoUSD || 0).toFixed(2)}
        </span>
      ),
    },
    {
      header: 'ADELANTOS ($)',
      accessorKey: 'totalAdelantosUSD',
      cell: (row) => (
        <span style={{ fontWeight: 700, color: row.totalAdelantosUSD ? '#dc2626' : '#94a3b8', fontFamily: 'monospace' }}>
          {row.totalAdelantosUSD ? `-$${row.totalAdelantosUSD.toFixed(2)}` : '$0.00'}
        </span>
      ),
    },
    {
      header: 'TOTAL NETO ($)',
      accessorKey: 'totalNetoUSD',
      sortable: true,
      cell: (row) => {
        const esParcial = Boolean(row.esPagadoParcial) && !row.pagado;
        const m = esParcial ? calcularPagadoYPendienteFinca(row) : null;
        return (
          <div>
            <span style={{ fontWeight: 800, color: '#059669', fontSize: '14px', fontFamily: 'monospace' }}>
              ${(row.totalNetoUSD || 0).toFixed(2)}
            </span>
            {esParcial && m && (
              <div style={{ fontSize: '10px', fontFamily: 'monospace', marginTop: '2px', lineHeight: 1.25 }}>
                <div style={{ color: '#047857', fontWeight: 800 }}>Pagado: ${m.pagadoUSD.toFixed(2)}</div>
                <div style={{ color: '#b45309', fontWeight: 800 }}>Resta: ${m.pendienteUSD.toFixed(2)}</div>
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: 'MONTO BS (TASA BCV)',
      accessorKey: 'totalNetoBs',
      cell: (row) => {
        const esParcial = Boolean(row.esPagadoParcial) && !row.pagado;
        const m = esParcial ? calcularPagadoYPendienteFinca(row) : null;
        return (
          <div>
            <div style={{ fontWeight: 800, color: '#b45309', fontSize: '13px', fontFamily: 'monospace' }}>
              Bs. {(row.totalNetoBs || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            {esParcial && m && (
              <div style={{ fontSize: '10px', fontWeight: 800, color: '#b45309', fontFamily: 'monospace' }}>
                Resta: Bs. {m.pendienteBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            )}
            <span style={{ fontSize: '10.5px', color: '#94a3b8' }}>Tasa: {row.tasaBCV || 0}</span>
          </div>
        );
      },
    },
    {
      header: 'ESTADO',
      accessorKey: 'pagado',
      sortable: true,
      cell: (row) => {
        const esParcial = Boolean(row.esPagadoParcial);
        const tieneDos = ((row.totalLitrosVaca || 0) + (row.totalLitrosAcidos || 0) > 0) && (row.totalLitrosBufala || 0) > 0;
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
            <span
              className="badge"
              style={{
                background: row.pagado ? '#ecfdf5' : esParcial ? '#eff6ff' : '#fffbeb',
                color: row.pagado ? '#047857' : esParcial ? '#1d4ed8' : '#b45309',
                border: `1px solid ${row.pagado ? '#a7f3d0' : esParcial ? '#93c5fd' : '#fde68a'}`,
                fontWeight: 800,
                fontSize: '11px',
                padding: '3px 8px',
                borderRadius: '6px',
                whiteSpace: 'nowrap',
              }}
            >
              <i className={`fa-solid ${row.pagado ? 'fa-circle-check' : esParcial ? 'fa-circle-half-stroke' : 'fa-clock'}`} style={{ marginRight: '4px' }}></i>
              {row.pagado ? 'Pagado' : esParcial ? 'Parcial' : 'Pendiente'}
            </span>
            {tieneDos && (
              <div style={{ display: 'flex', gap: '4px', fontSize: '9.5px', fontWeight: 800 }}>
                <span style={{ color: row.esPagadoVaca ? '#047857' : '#b45309' }}>
                  Vaca {row.esPagadoVaca ? '✓' : '⏳'}
                </span>
                <span style={{ color: '#cbd5e1' }}>|</span>
                <span style={{ color: row.esPagadoBufala ? '#047857' : '#b45309' }}>
                  Búf {row.esPagadoBufala ? '✓' : '⏳'}
                </span>
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: 'ACCIONES',
      className: 'text-right',
      cell: (row) => (
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '6px' }}>
          {/* BOTÓN WHATSAPP SOLICITADO */}
          <button
            type="button"
            onClick={() => abrirMenuWhatsApp(row)}
            className="btn btn-sm"
            style={{
              height: '32px',
              padding: '0 10px',
              fontSize: '11.5px',
              fontWeight: 800,
              background: '#25d366',
              color: '#ffffff',
              border: 'none',
              borderRadius: '7px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              cursor: 'pointer',
              boxShadow: '0 2px 6px rgba(37, 211, 102, 0.3)',
            }}
            title="Enviar o copiar relación para WhatsApp"
          >
            <i className="fa-brands fa-whatsapp" style={{ fontSize: '14px' }}></i> WhatsApp
          </button>

          {/* BOTÓN RECIBO OFICIAL */}
          <button
            type="button"
            onClick={() => {
              setFincaRecibo(row);
              setTabRecibo('voucher');
              setModalRecibo(true);
            }}
            className="btn btn-sm"
            style={{
              height: '32px',
              padding: '0 9px',
              fontSize: '11.5px',
              fontWeight: 700,
              background: '#eff6ff',
              color: '#0284c7',
              border: '1px solid #bfdbfe',
              borderRadius: '7px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              cursor: 'pointer',
            }}
            title="Ver / Imprimir Comprobante Oficial"
          >
            <i className="fa-solid fa-file-invoice"></i> Recibo
          </button>

          {/* BOTÓN PAGAR / REVERTIR PAGO */}
          {!row.pagado ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setFincaPago(row);
                  setReferenciaPago('');
                  setPagarVacaChecked(!row.esPagadoVaca);
                  setPagarBufalaChecked(!row.esPagadoBufala);
                  setModalPagar(true);
                }}
                className="btn btn-sm"
                style={{
                  height: '32px',
                  padding: '0 10px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  background: 'linear-gradient(135deg, #059669, #047857)',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '7px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  cursor: 'pointer',
                }}
                title={row.esPagadoParcial ? 'Pagar el tipo de leche restante' : 'Registrar pago bancario'}
              >
                <i className="fa-solid fa-money-bill-wave"></i> {row.esPagadoParcial ? 'Pagar Restante' : 'Pagar'}
              </button>
              {row.esPagadoParcial && (
                <button
                  type="button"
                  disabled={revertirMutation.isPending}
                  onClick={() => handleRevertirPago(row, row.esPagadoVaca ? 'VACA' : 'BUFALA')}
                  className="btn btn-sm"
                  style={{
                    height: '32px',
                    padding: '0 8px',
                    fontSize: '11px',
                    fontWeight: 800,
                    background: '#fef3c7',
                    color: '#b45309',
                    border: '1px solid #fcd34d',
                    borderRadius: '7px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    cursor: 'pointer',
                  }}
                  title={`Revertir pago parcial (${row.esPagadoVaca ? 'Vaca' : 'Búfala'})`}
                >
                  <i className="fa-solid fa-rotate-left"></i>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              disabled={revertirMutation.isPending}
              onClick={() => handleRevertirPago(row)}
              className="btn btn-sm"
              style={{
                height: '32px',
                padding: '0 10px',
                fontSize: '11.5px',
                fontWeight: 800,
                background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                color: '#ffffff',
                border: 'none',
                borderRadius: '7px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                cursor: revertirMutation.isPending ? 'not-allowed' : 'pointer',
              }}
              title="Revertir pago registrado"
            >
              <i className="fa-solid fa-rotate-left"></i> Revertir Pago
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <section id="tab-liquidacion" className="tab-content active" style={{ display: 'block' }}>
      {/* CABECERA VISTA 1:1 */}
      <div
        className="view-header"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '15px',
          marginBottom: '20px',
        }}
      >
        <div>
          <h1 className="view-title" style={{ fontSize: '24px', fontWeight: 900, color: '#0f172a', margin: 0 }}>
            Liquidación y Nómina de Productores
          </h1>
          <p className="view-subtitle" style={{ color: '#64748b', fontSize: '13.5px', margin: '4px 0 0 0' }}>
            Corte semanal (Martes a Lunes), deducción de adelantos y nómina bancaria
          </p>
        </div>

        <div className="view-actions" style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          {/* Selector de Semana */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              background: '#ffffff',
              border: '1.5px solid #cbd5e1',
              padding: '4px 10px',
              borderRadius: '8px',
              boxShadow: '0 2px 6px rgba(0,0,0,0.04)',
            }}
          >
            <label style={{ fontSize: '12.5px', fontWeight: 800, color: '#1e293b', whiteSpace: 'nowrap' }}>
              <i className="fa-solid fa-calendar-week" style={{ color: '#0284c7', marginRight: '6px' }}></i> Semana:
            </label>
            <div style={{ minWidth: '290px' }}>
              <SearchableSelect
                value={cicloSeleccionadoId || cicloActivo?.id || ''}
                onChange={(val) => setCicloSeleccionadoId(val ? Number(val) : undefined)}
                placeholder="Seleccionar semana operativa..."
                searchPlaceholder="Buscar semana o fecha..."
                allowClear={false}
                options={ciclosOrdenados.map((c) => {
                  const esActivo =
                    c.estado?.toUpperCase() === 'ABIERTO' ||
                    c.estado?.toUpperCase() === 'ACTIVO' ||
                    (c as any).Estado === 'ABIERTO' ||
                    (c as any).Estado === 'ACTIVO';
                  const fIni = c.fechaInicio ? new Date(c.fechaInicio).toLocaleDateString('es-VE') : '';
                  const fFin = c.fechaFin ? new Date(c.fechaFin).toLocaleDateString('es-VE') : '';
                  return {
                    value: c.id,
                    label: `Semana #${c.numeroSemana || c.id} (${fIni} al ${fFin})`,
                    badge: esActivo ? 'ACTIVA' : undefined,
                  };
                })}
              />
            </div>
          </div>
        </div>
      </div>

      {/* CARD PRINCIPAL */}
      <div className="content-card" style={{ padding: '20px', borderRadius: '14px', background: '#ffffff', border: '1px solid #e2e8f0', boxShadow: '0 4px 14px rgba(0,0,0,0.03)' }}>
        {/* CARD HEAD CON SUBTEXT Y FILTROS */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '14px',
            marginBottom: '16px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, fontSize: '16.5px', fontWeight: 900, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <i className="fa-solid fa-calculator" style={{ color: '#0284c7' }}></i> Pre-Liquidación de la Semana
            </h3>
            <span
              style={{
                fontSize: '12px',
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                background: '#ecfdf5',
                border: '1.5px solid #6ee7b7',
                color: '#047857',
                padding: '3px 10px',
                borderRadius: '6px',
              }}
            >
              <i className="fa-solid fa-circle-check"></i>
              Pagadas: {totalPagados} / {preliquidacion.length}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            {/* Toggle Modo: Por Finca vs Consolidado */}
            <div style={{ display: 'inline-flex', background: '#f1f5f9', padding: '3px', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
              <button
                type="button"
                onClick={() => setModoAgrupacion('FINCA')}
                style={{
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 800,
                  borderRadius: '6px',
                  background: modoAgrupacion === 'FINCA' ? '#0284c7' : 'transparent',
                  color: modoAgrupacion === 'FINCA' ? '#ffffff' : '#64748b',
                  border: 'none',
                  cursor: 'pointer',
                  transition: 'all 0.2s',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className="fa-solid fa-leaf"></i> Por Finca
              </button>
              <button
                type="button"
                onClick={() => setModoAgrupacion('PROPIETARIO')}
                style={{
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 800,
                  borderRadius: '6px',
                  background: modoAgrupacion === 'PROPIETARIO' ? '#0284c7' : 'transparent',
                  color: modoAgrupacion === 'PROPIETARIO' ? '#ffffff' : '#64748b',
                  border: 'none',
                  cursor: 'pointer',
                  transition: 'all 0.2s',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className="fa-solid fa-users"></i> Consolidado por Productor
              </button>
            </div>

            {/* Filtro Estado */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#475569' }}>
              <label style={{ whiteSpace: 'nowrap' }}>
                <i className="fa-solid fa-filter" style={{ color: '#10b981', marginRight: '4px' }}></i> Estado:
              </label>
              <div style={{ minWidth: '145px' }}>
                <SearchableSelect
                  value={filtroEstado}
                  onChange={(val) => setFiltroEstado(String(val || 'TODOS'))}
                  options={[
                    { value: 'TODOS', label: 'Todos' },
                    { value: 'PENDIENTE', label: '⏳ Pendientes' },
                    { value: 'PAGADO', label: '✅ Pagados' },
                  ]}
                  placeholder="Todos"
                />
              </div>
            </div>

            {/* Filtro Banco */}
            {listaBancos.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#475569' }}>
                <label style={{ whiteSpace: 'nowrap' }}>
                  <i className="fa-solid fa-building-columns" style={{ color: '#0284c7', marginRight: '4px' }}></i> Banco:
                </label>
                <div style={{ minWidth: '170px' }}>
                  <SearchableSelect
                    value={filtroBanco}
                    onChange={(val) => setFiltroBanco(String(val || 'TODOS'))}
                    options={[
                      { value: 'TODOS', label: 'Todos los Bancos' },
                      ...listaBancos.map((b) => ({ value: b, label: b })),
                    ]}
                    placeholder="Todos los Bancos"
                  />
                </div>
              </div>
            )}

            {/* Botón Limpiar filtros */}
            {(filtroEstado !== 'TODOS' || filtroBanco !== 'TODOS') && (
              <button
                type="button"
                onClick={() => {
                  setFiltroEstado('TODOS');
                  setFiltroBanco('TODOS');
                }}
                className="h-9 px-3 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <i className="fa-solid fa-filter-circle-xmark"></i> Limpiar
              </button>
            )}

            {/* Botón Actualizar BCV */}
            <button
              type="button"
              onClick={handleActualizarTasaPendientes}
              className="btn"
              style={{
                height: '36px',
                padding: '0 13px',
                fontSize: '12px',
                fontWeight: 800,
                borderRadius: '8px',
                background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                color: '#ffffff',
                border: 'none',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                boxShadow: '0 2px 5px rgba(217, 119, 6, 0.3)',
                whiteSpace: 'nowrap',
              }}
              title="Actualizar Tasa BCV a todas las fincas NO PAGADAS (Pendientes)"
            >
              <i className="fa-solid fa-arrows-rotate"></i> Actualizar BCV (Pendientes)
            </button>
          </div>
        </div>

        {/* PANEL RESUMEN FINANCIERO DE PAGO (1:1 con index.html) */}
        <div
          id="panelResumenFinanciero"
          style={{
            marginBottom: '20px',
            background: 'linear-gradient(135deg, #0f172a 0%, #1a2744 100%)',
            borderRadius: '14px',
            border: '1.5px solid #334155',
            padding: '16px 20px',
            boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <i className="fa-solid fa-chart-pie" style={{ color: '#38bdf8', fontSize: '18px' }}></i>
              <span style={{ color: '#94a3b8', fontSize: '12.5px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                Resumen de Pago del Ciclo
              </span>
            </div>

            <div className="tzl-kpi-focus" style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', flex: 1, justifyContent: 'flex-end' }}>
              {/* TOTAL NÓMINA (CLICABLE) */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setFiltroEstado('TODOS')}
                style={{
                  background: 'rgba(255,255,255,0.05)',
                  border: filtroEstado === 'TODOS' ? '2px solid #38bdf8' : '1px solid #334155',
                  borderRadius: '10px',
                  padding: '10px 16px',
                  minWidth: '150px',
                  textAlign: 'center',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                <div style={{ fontSize: '10.5px', color: '#94a3b8', fontWeight: 800, textTransform: 'uppercase', marginBottom: '4px' }}>
                  <i className="fa-solid fa-sigma"></i> TOTAL NÓMINA
                </div>
                <div style={{ fontSize: '15px', fontWeight: 900, color: '#e2e8f0', fontFamily: 'monospace' }}>
                  $ {totalNetoUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#94a3b8', fontFamily: 'monospace' }}>
                  Bs. {totalNetoBs.toLocaleString('es-VE', { maximumFractionDigits: 0 })}
                </div>
              </div>

              {/* YA PAGADO (CLICABLE) */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setFiltroEstado((prev) => (prev === 'PAGADO' ? 'TODOS' : 'PAGADO'))}
                style={{
                  background: 'rgba(4,120,87,0.15)',
                  border: filtroEstado === 'PAGADO' ? '2px solid #34d399' : '1.5px solid #065f46',
                  borderRadius: '10px',
                  padding: '10px 16px',
                  minWidth: '150px',
                  textAlign: 'center',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                <div style={{ fontSize: '10.5px', color: '#6ee7b7', fontWeight: 800, textTransform: 'uppercase', marginBottom: '4px' }}>
                  <i className="fa-solid fa-circle-check"></i> YA PAGADO
                </div>
                <div style={{ fontSize: '15px', fontWeight: 900, color: '#34d399', fontFamily: 'monospace' }}>
                  $ {pagadoUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#6ee7b7', fontFamily: 'monospace' }}>
                  Bs. {pagadoBs.toLocaleString('es-VE', { maximumFractionDigits: 0 })}
                </div>
              </div>

              {/* POR PAGAR (CLICABLE) */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setFiltroEstado((prev) => (prev === 'PENDIENTE' ? 'TODOS' : 'PENDIENTE'))}
                style={{
                  background: 'rgba(180,83,9,0.15)',
                  border: filtroEstado === 'PENDIENTE' ? '2px solid #fbbf24' : '1.5px solid #92400e',
                  borderRadius: '10px',
                  padding: '10px 16px',
                  minWidth: '150px',
                  textAlign: 'center',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                <div style={{ fontSize: '10.5px', color: '#fde68a', fontWeight: 800, textTransform: 'uppercase', marginBottom: '4px' }}>
                  <i className="fa-solid fa-clock"></i> POR PAGAR
                </div>
                <div style={{ fontSize: '16px', fontWeight: 900, color: '#fbbf24', fontFamily: 'monospace' }}>
                  $ {pendienteUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#fde68a', fontFamily: 'monospace' }}>
                  Bs. {pendienteBs.toLocaleString('es-VE', { maximumFractionDigits: 0 })}
                </div>
              </div>

              {/* PROGRESO */}
              <div
                style={{
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid #334155',
                  borderRadius: '10px',
                  padding: '10px 16px',
                  minWidth: '130px',
                  textAlign: 'center',
                }}
              >
                <div style={{ fontSize: '10.5px', color: '#94a3b8', fontWeight: 800, textTransform: 'uppercase', marginBottom: '4px' }}>
                  <i className="fa-solid fa-percent"></i> PROGRESO
                </div>
                <div style={{ fontSize: '18px', fontWeight: 900, color: '#38bdf8' }}>{porcentajeProgreso}%</div>
                <div style={{ background: '#1e293b', borderRadius: '4px', height: '6px', marginTop: '4px', overflow: 'hidden' }}>
                  <div
                    style={{
                      background: 'linear-gradient(90deg, #10b981, #34d399)',
                      height: '100%',
                      width: `${porcentajeProgreso}%`,
                      borderRadius: '4px',
                      transition: 'width 0.5s ease',
                    }}
                  ></div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* TABLA USANDO DATATABLE CON BUSCADOR, PAGINADOR Y EXPORTACIÓN (MASTER RULE #2) */}
        <DataTable
          data={preliquidacionVisual}
          columns={columns}
          isLoading={isLoading}
          searchPlaceholder="Buscar por finca, propietario, código o banco..."
          exportFileName={`nomina_liquidacion_${cicloActivo?.codigo || 'semana'}`}
          searchFilter={(row, term) => {
            const t = term.toLowerCase();
            return (
              row.fincaNombre.toLowerCase().includes(t) ||
              row.propietarioNombre.toLowerCase().includes(t) ||
              (row.fincaCodigo || '').toLowerCase().includes(t) ||
              (row.bancoNombre || '').toLowerCase().includes(t) ||
              (row.numeroCuenta || '').toLowerCase().includes(t) ||
              (row.pagoMovil || '').toLowerCase().includes(t)
            );
          }}
        />

        {/* PANEL FLOTANTE DE UNIFICACIÓN / PAGOS EN LOTE 1:1 CON V2_3_11_26 (Image 5) */}
        {fincasSeleccionadas.length > 0 && (
          <>
          <div style={{ height: '150px' }} />
          <div
            id="panelBarraUnificarPagos"
            className="fixed bottom-4 left-4 right-20 lg:left-[268px]"
            style={{
              background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.97) 0%, rgba(30, 41, 59, 0.97) 100%)',
              backdropFilter: 'blur(12px)',
              color: '#ffffff',
              borderRadius: '16px',
              padding: '14px 18px',
              boxShadow: '0 22px 48px -12px rgba(2, 6, 23, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.06) inset',
              border: '1px solid rgba(59, 130, 246, 0.45)',
              zIndex: 40,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'stretch',
                flexWrap: 'wrap',
                gap: '14px',
              }}
            >
              {/* Lado izquierdo: Cabecera, Píldoras y Resumen */}
              <div style={{ flex: 1, minWidth: '300px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span
                      className="badge"
                      style={{
                        background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
                        color: '#ffffff',
                        fontWeight: 800,
                        fontSize: '11px',
                        letterSpacing: '0.03em',
                        padding: '4px 10px',
                        borderRadius: '8px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        boxShadow: '0 2px 8px rgba(37, 99, 235, 0.35)',
                      }}
                    >
                      <i className="fa-solid fa-link"></i> UNIFICACIÓN DE PAGOS
                    </span>
                    <span
                      id="labelContadorFincasUnificar"
                      style={{
                        fontWeight: 800,
                        fontSize: '12.5px',
                        color: '#bfdbfe',
                        background: 'rgba(59, 130, 246, 0.14)',
                        border: '1px solid rgba(59, 130, 246, 0.28)',
                        padding: '3px 10px',
                        borderRadius: '999px',
                      }}
                    >
                      {fincasSeleccionadasObjetos.length} Finca{fincasSeleccionadasObjetos.length > 1 ? 's' : ''} Seleccionada{fincasSeleccionadasObjetos.length > 1 ? 's' : ''}
                    </span>
                  </div>
                </div>

                {/* Lista compacta de píldoras por finca seleccionada */}
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '6px',
                    maxHeight: '86px',
                    overflowY: 'auto',
                    paddingRight: '4px',
                    scrollbarWidth: 'thin',
                    scrollbarColor: 'rgba(148, 163, 184, 0.35) transparent',
                  }}
                >
                  {fincasSeleccionadasObjetos.map((f) => {
                    const nom = f.fincaNombre;
                    const bUSD = Number(f.totalBrutoUSD ?? (f as any).totalUSD ?? (f as any).TotalUSD ?? ((f.totalLitros || 0) * (f.precioLitroUSD || 0)));
                    const adUSD = Number(f.totalAdelantosUSD ?? (f as any).TotalAdelantosUSD ?? 0);
                    const tasa = Number(f.tasaBCV || (f as any).tasaBcv || cicloActivo?.tasaBCVCierre || (bUSD > 0 && (f as any).totalBrutoBs ? ((f as any).totalBrutoBs / bUSD) : 1));
                    const bBs = Number((f as any).totalBrutoBs ?? (bUSD * tasa));
                    const adBs = Number((f as any).totalAdelantosBs ?? (adUSD * tasa));
                    const netoFincaBs = Math.max(0, bBs - adBs);
                    const netoFincaUSD = Math.max(0, bUSD - adUSD);
                    const esDeudorFinca = adUSD > bUSD + 0.01;
                    const remUSD = Math.max(0, adUSD - bUSD);
                    const remBs = Math.max(0, adBs - bBs);

                    if (esDeudorFinca) {
                      return (
                        <span
                          key={f.fincaId}
                          style={{
                            display: 'inline-block',
                            background: 'rgba(239, 68, 68, 0.14)',
                            padding: '4px 10px',
                            borderRadius: '8px',
                            border: '1px solid rgba(239, 68, 68, 0.5)',
                            fontSize: '11.5px',
                          }}
                        >
                          <strong style={{ color: '#ffffff' }}>{nom}:</strong>{' '}
                          <span style={{ color: '#fca5a5', fontWeight: 800 }}>Bs. 0,00 ($0.00 USD)</span>
                          <span style={{ color: '#fca5a5', fontWeight: 700, display: 'block', fontSize: '10px' }}>
                            <i className="fa-solid fa-circle-minus"></i> Adelanto: -${adUSD.toFixed(2)} USD (-Bs. {adBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })})
                          </span>
                          <small style={{ color: '#f87171', fontWeight: 800, display: 'block', fontSize: '10px' }}>
                            (Saldo deudor: -${remUSD.toFixed(2)} USD / -Bs. {remBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })})
                          </small>
                        </span>
                      );
                    } else if (adUSD > 0) {
                      return (
                        <span
                          key={f.fincaId}
                          style={{
                            display: 'inline-block',
                            background: 'rgba(30, 41, 59, 0.75)',
                            padding: '4px 10px',
                            borderRadius: '8px',
                            border: '1px solid rgba(59, 130, 246, 0.45)',
                            fontSize: '11.5px',
                          }}
                        >
                          <strong style={{ color: '#f8fafc' }}>{nom}:</strong>{' '}
                          <span style={{ color: '#34d399', fontWeight: 800 }}>
                            + Bs. {netoFincaBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                          </span>{' '}
                          <small style={{ color: '#6ee7b7', fontWeight: 700, fontSize: '10.5px' }}>
                            (${netoFincaUSD.toFixed(2)} USD)
                          </small>
                          <span style={{ color: '#fca5a5', fontWeight: 700, display: 'block', fontSize: '10px' }}>
                            <i className="fa-solid fa-circle-minus"></i> Adelanto: -${adUSD.toFixed(2)} USD (-Bs. {adBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })})
                          </span>
                        </span>
                      );
                    } else {
                      return (
                        <span
                          key={f.fincaId}
                          style={{
                            display: 'inline-block',
                            background: 'rgba(16, 185, 129, 0.08)',
                            padding: '4px 10px',
                            borderRadius: '8px',
                            border: '1px solid rgba(16, 185, 129, 0.35)',
                            fontSize: '11.5px',
                          }}
                        >
                          <strong style={{ color: '#f8fafc' }}>{nom}:</strong>{' '}
                          <span style={{ color: '#34d399', fontWeight: 800 }}>
                            + Bs. {netoFincaBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                          </span>{' '}
                          <small style={{ color: '#6ee7b7', fontWeight: 700, fontSize: '10.5px' }}>
                            (${netoFincaUSD.toFixed(2)} USD)
                          </small>
                        </span>
                      );
                    }
                  })}
                </div>

                {/* Línea de Resumen Total Bruto, Adelantos y Deudas */}
                <div
                  id="detalleFincasUnificarResumen"
                  style={{
                    fontSize: '11.5px',
                    color: '#cbd5e1',
                    display: 'flex',
                    gap: '10px',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                    paddingTop: '7px',
                  }}
                >
                  <span style={{ background: 'rgba(56, 189, 248, 0.1)', border: '1px solid rgba(56, 189, 248, 0.25)', padding: '2px 8px', borderRadius: '6px' }}>
                    Litros: <strong style={{ color: '#38bdf8' }}>{resumenSeleccion.totalLitros.toLocaleString()} Lts</strong>
                  </span>
                  <span style={{ background: 'rgba(56, 189, 248, 0.1)', border: '1px solid rgba(56, 189, 248, 0.25)', padding: '2px 8px', borderRadius: '6px' }}>
                    Bruto:{' '}
                    <strong style={{ color: '#38bdf8' }}>
                      ${resumenSeleccion.totalUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (Bs. {resumenSeleccion.totalBrutoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                    </strong>
                  </span>
                  {resumenSeleccion.totalAdelantosUSD > 0 ? (
                    <span
                      style={{
                        color: '#fca5a5',
                        fontWeight: 800,
                        background: 'rgba(239, 68, 68, 0.14)',
                        padding: '2px 8px',
                        borderRadius: '6px',
                        border: '1px solid rgba(239, 68, 68, 0.45)',
                      }}
                    >
                      <i className="fa-solid fa-circle-minus"></i> Adelantos: -${resumenSeleccion.totalAdelantosUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (-Bs. {resumenSeleccion.totalAdelantosBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                    </span>
                  ) : (
                    <span style={{ color: '#94a3b8' }}>
                      Adelantos: <strong style={{ color: '#cbd5e1' }}>$0.00</strong>
                    </span>
                  )}
                  {resumenSeleccion.esDeudorTotal && (
                    <span
                      style={{
                        color: '#fca5a5',
                        fontWeight: 800,
                        background: 'rgba(239, 68, 68, 0.2)',
                        padding: '2px 8px',
                        borderRadius: '6px',
                        border: '1px solid rgba(239, 68, 68, 0.5)',
                      }}
                    >
                      <i className="fa-solid fa-triangle-exclamation"></i> Sigue Debiendo: -${resumenSeleccion.deudaRestanteUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD (-Bs. {resumenSeleccion.deudaRestanteBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                    </span>
                  )}
                </div>
              </div>

              {/* Lado derecho: Tarjeta de Neto Total y Botones de Acción */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '14px',
                  flexWrap: 'wrap',
                  background: 'rgba(2, 6, 23, 0.45)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: '12px',
                  padding: '10px 14px',
                }}
              >
                <div style={{ textAlign: 'right' }}>
                  <small style={{ color: '#94a3b8', fontSize: '10px', fontWeight: 700, letterSpacing: '0.06em', display: 'block', textTransform: 'uppercase' }}>
                    Neto Total Unificado
                  </small>
                  {resumenSeleccion.esDeudorTotal ? (
                    <div>
                      <span id="montoNetoTotalUnificadoDisplay" style={{ fontSize: '21px', fontWeight: 900, color: '#f87171', lineHeight: 1.15 }}>
                        Bs. 0,00
                      </span>
                      <small style={{ fontSize: '11px', fontWeight: 800, color: '#fca5a5', display: 'block' }}>
                        (Deuda: -${resumenSeleccion.deudaRestanteUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD)
                      </small>
                    </div>
                  ) : (
                    <div>
                      <span id="montoNetoTotalUnificadoDisplay" style={{ fontSize: '21px', fontWeight: 900, color: '#34d399', lineHeight: 1.15 }}>
                        Bs. {resumenSeleccion.totalNetoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                      <small style={{ color: '#6ee7b7', display: 'block', fontSize: '11.5px', fontWeight: 700 }}>
                        (${resumenSeleccion.totalNetoUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD)
                      </small>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={cancelarSeleccion}
                    className="btn btn-outline"
                    style={{
                      color: '#cbd5e1',
                      border: '1px solid rgba(148, 163, 184, 0.35)',
                      fontSize: '12px',
                      fontWeight: 700,
                      padding: '9px 12px',
                      borderRadius: '10px',
                      background: 'rgba(30, 41, 59, 0.6)',
                      cursor: 'pointer',
                    }}
                  >
                    <i className="fa-solid fa-xmark"></i> Desmarcar
                  </button>

                  <button
                    type="button"
                    id="btnEjecutarPagoUnificado"
                    onClick={ejecutarPagoUnificado}
                    disabled={procesandoLote}
                    className="btn btn-primary"
                    style={{
                      background: resumenSeleccion.esDeudorTotal
                        ? 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)'
                        : 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                      border: 'none',
                      fontSize: '12.5px',
                      fontWeight: 800,
                      padding: '10px 16px',
                      borderRadius: '10px',
                      boxShadow: resumenSeleccion.esDeudorTotal ? '0 4px 14px rgba(239, 68, 68, 0.35)' : '0 4px 14px rgba(16, 185, 129, 0.35)',
                      cursor: procesandoLote ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      color: '#ffffff',
                    }}
                  >
                    <i className={procesandoLote ? 'fa-solid fa-spinner fa-spin' : 'fa-solid fa-credit-card'}></i>{' '}
                    {procesandoLote
                      ? 'Procesando...'
                      : resumenSeleccion.esDeudorTotal
                      ? `Compensar y Registrar Adelanto (${fincasSeleccionadasObjetos.length} Finca${fincasSeleccionadasObjetos.length === 1 ? '' : 's'})`
                      : `Realizar Pago Unificado (${fincasSeleccionadasObjetos.length} Finca${fincasSeleccionadasObjetos.length === 1 ? '' : 's'})`}
                  </button>
                </div>
              </div>
            </div>
          </div>
          </>
        )}
      </div>

      {/* MODAL COMPROBANTE OFICIAL DE PAGO Y WHATSAPP (Image 4 Redesign) */}
      {modalRecibo && fincaRecibo && (() => {
        const productor = (fincaRecibo.propietarioNombre || (fincaRecibo as any).propietario || (fincaRecibo as any).Propietario || '').trim() || fincaRecibo.fincaNombre;
        const brutoUSD = Number(fincaRecibo.totalBrutoUSD ?? (fincaRecibo as any).totalUSD ?? (fincaRecibo as any).TotalUSD ?? ((fincaRecibo.totalLitros || 0) * (fincaRecibo.precioLitroUSD || 0)));
        const adelantoUSD = Number(fincaRecibo.totalAdelantosUSD ?? (fincaRecibo as any).TotalAdelantosUSD ?? 0);
        const netoUSD = Number(fincaRecibo.totalNetoUSD !== undefined && fincaRecibo.totalNetoUSD !== null ? fincaRecibo.totalNetoUSD : Math.max(0, brutoUSD - adelantoUSD));
        const tasa = Number(fincaRecibo.tasaBCV || (fincaRecibo as any).tasaBcv || (fincaRecibo as any).TasaBcv || cicloActivo?.tasaBCVCierre || (brutoUSD > 0 && (fincaRecibo as any).totalBrutoBs ? ((fincaRecibo as any).totalBrutoBs / brutoUSD) : 1));
        const netoBs = Number(fincaRecibo.totalNetoBs || (fincaRecibo as any).TotalNetoBs || (netoUSD * tasa));

        return (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 1000,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(15, 23, 42, 0.75)',
              backdropFilter: 'blur(6px)',
              padding: '16px',
              overflowY: 'auto',
            }}
          >
            <div
              className="content-card"
              style={{
                width: '100%',
                maxWidth: reciboConfig.orientacion === 'horizontal' ? '1080px' : '680px',
                padding: '0',
                overflow: 'hidden',
                borderRadius: '16px',
                maxHeight: '90vh',
                display: 'flex',
                flexDirection: 'column',
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
              }}
            >
              {/* Header Modal */}
              <div
                style={{
                  padding: '16px 22px',
                  background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  borderBottom: '1px solid rgba(255,255,255,0.1)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '10px',
                      background: 'rgba(56, 189, 248, 0.15)',
                      color: '#38bdf8',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '18px',
                    }}
                  >
                    <i className="fa-solid fa-file-invoice-dollar"></i>
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#ffffff' }}>
                      Comprobante Oficial de Liquidación
                    </h3>
                    <p style={{ margin: '1px 0 0 0', fontSize: '11.5px', color: '#94a3b8' }}>
                      Relación oficial semanal de pago y recepción de leche
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalRecibo(false)}
                  style={{
                    background: 'rgba(255,255,255,0.1)',
                    border: 'none',
                    color: '#cbd5e1',
                    cursor: 'pointer',
                    width: '30px',
                    height: '30px',
                    borderRadius: '8px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '18px',
                  }}
                >
                  &times;
                </button>
              </div>

              {/* Selector de sub-vista dentro del modal */}
              <div style={{ display: 'flex', gap: '8px', padding: '12px 20px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                <button
                  type="button"
                  onClick={() => setTabRecibo('voucher')}
                  style={{
                    padding: '8px 16px',
                    fontSize: '12px',
                    fontWeight: 800,
                    borderRadius: '8px',
                    border: tabRecibo === 'voucher' ? '1.5px solid #0f172a' : '1px solid #cbd5e1',
                    cursor: 'pointer',
                    background: tabRecibo === 'voucher' ? '#0f172a' : '#ffffff',
                    color: tabRecibo === 'voucher' ? '#ffffff' : '#64748b',
                    boxShadow: tabRecibo === 'voucher' ? '0 2px 6px rgba(0,0,0,0.15)' : 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <i className="fa-solid fa-receipt"></i> 1. Comprobante / Recibo
                </button>
                <button
                  type="button"
                  onClick={() => setTabRecibo('whatsapp')}
                  style={{
                    padding: '8px 16px',
                    fontSize: '12px',
                    fontWeight: 800,
                    borderRadius: '8px',
                    border: tabRecibo === 'whatsapp' ? '1.5px solid #16a34a' : '1px solid #cbd5e1',
                    cursor: 'pointer',
                    background: tabRecibo === 'whatsapp' ? '#16a34a' : '#ffffff',
                    color: tabRecibo === 'whatsapp' ? '#ffffff' : '#64748b',
                    boxShadow: tabRecibo === 'whatsapp' ? '0 2px 6px rgba(22,163,74,0.25)' : 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <i className="fa-brands fa-whatsapp"></i> 2. Formato WhatsApp
                </button>
              </div>

              {/* Contenido del Modal con Scroll */}
              <div style={{ padding: '20px', overflowY: 'auto', flex: 1, background: '#f8fafc' }}>
                {tabRecibo === 'voucher' ? (
                  <ReciboLiquidacionVisual
                    containerId="areaImpresionReciboPago"
                    empresa={{
                      nombreEmpresa: empresaNombre,
                      rif: empresaRif,
                      telefono: empresaConfig?.telefono || (empresaConfig as any)?.Telefono || '',
                      email: empresaConfig?.email || (empresaConfig as any)?.Email || '',
                      direccion: empresaConfig?.direccion || (empresaConfig as any)?.Direccion || '',
                      logoUrl: empresaConfig?.logoUrl || (empresaConfig as any)?.LogoUrl || '',
                    }}
                    config={reciboConfig}
                    datos={{
                      numeroRecibo: String(fincaRecibo.fincaId).padStart(5, '0'),
                      semanaTexto: semanaTextoFormateada,
                      fechaEmision: new Date().toLocaleDateString('es-VE'),
                      fincaNombre: fincaRecibo.fincaNombre,
                      propietarioNombre: productor,
                      cedulaRif: fincaRecibo.cedulaRif,
                      bancoNombre: fincaRecibo.bancoNombre,
                      numeroCuenta: fincaRecibo.numeroCuenta,
                      pagoMovil: fincaRecibo.pagoMovil,
                      totalLitros: fincaRecibo.totalLitros || 0,
                      totalLitrosVaca: fincaRecibo.totalLitrosVaca || 0,
                      totalLitrosBufala: fincaRecibo.totalLitrosBufala || 0,
                      totalLitrosAcidos: fincaRecibo.totalLitrosAcidos || 0,
                      precioLitroVacaUSD: fincaRecibo.precioLitroUSD || 0,
                      precioLitroBufalaUSD: fincaRecibo.precioLitroBufalaUSD || 0,
                      precioLitroAcidaUSD: fincaRecibo.precioLitroAcidaUSD || 0,
                      totalBrutoUSD: brutoUSD,
                      totalAdelantosUSD: adelantoUSD,
                      totalNetoUSD: netoUSD,
                      tasaBCV: tasa,
                      totalNetoBs: netoBs,
                      referenciaPago: fincaRecibo.referenciaPago,
                      pagado: fincaRecibo.pagado,
                      detalleDiario: detalleDiarioRecibo,
                      cargandoDetalle: cargandoDetalleRecibo,
                    }}
                  />
                ) : (
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                      Texto formateado para WhatsApp (con emojis y datos de pago):
                    </label>
                    <textarea
                      readOnly
                      value={generarTextoWhatsApp(fincaRecibo)}
                      style={{
                        width: '100%',
                        height: '280px',
                        fontFamily: 'monospace',
                        fontSize: '12px',
                        padding: '12px',
                        borderRadius: '8px',
                        border: '1.5px solid #cbd5e1',
                        background: '#ffffff',
                        color: '#0f172a',
                        lineHeight: '1.5',
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Footer Modal con Botones */}
              <div
                style={{
                  padding: '14px 20px',
                  background: '#ffffff',
                  borderTop: '1px solid #e2e8f0',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={exportandoRecibo !== null || cargandoDetalleRecibo}
                    onClick={enviarReciboVisualWhatsApp}
                    className="btn"
                    style={{
                      background: '#16a34a',
                      color: '#ffffff',
                      fontWeight: 800,
                      fontSize: '12.5px',
                      padding: '8px 16px',
                      borderRadius: '8px',
                      border: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      cursor: 'pointer',
                      boxShadow: '0 2px 8px rgba(22,163,74,0.3)',
                      opacity: exportandoRecibo !== null || cargandoDetalleRecibo ? 0.65 : 1,
                    }}
                  >
                    <i className={`fa-brands ${exportandoRecibo === 'wa' ? 'fa-solid fa-spinner fa-spin' : 'fa-whatsapp'}`}></i>
                    {exportandoRecibo === 'wa' ? 'Preparando...' : 'Enviar por WhatsApp'}
                  </button>
                  <button
                    type="button"
                    onClick={() => copiarTextoWhatsApp(fincaRecibo)}
                    className="btn btn-outline"
                    style={{
                      fontWeight: 700,
                      fontSize: '12.5px',
                      padding: '8px 14px',
                      borderRadius: '8px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <i className="fa-regular fa-copy"></i> Copiar Texto
                  </button>
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {tabRecibo === 'voucher' && (
                    <>
                      <button
                        type="button"
                        disabled={exportandoRecibo !== null || cargandoDetalleRecibo}
                        onClick={descargarReciboPdf}
                        className="btn"
                        style={{
                          background: '#dc2626',
                          color: '#ffffff',
                          fontWeight: 800,
                          fontSize: '12.5px',
                          padding: '8px 14px',
                          borderRadius: '8px',
                          border: 'none',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          cursor: 'pointer',
                          opacity: exportandoRecibo !== null || cargandoDetalleRecibo ? 0.65 : 1,
                        }}
                      >
                        <i className={`fa-solid ${exportandoRecibo === 'pdf' ? 'fa-spinner fa-spin' : 'fa-file-pdf'}`}></i>
                        {exportandoRecibo === 'pdf' ? 'Generando...' : 'Guardar PDF'}
                      </button>
                      <button
                        type="button"
                        disabled={exportandoRecibo !== null || cargandoDetalleRecibo}
                        onClick={descargarReciboPng}
                        className="btn"
                        style={{
                          background: '#0284c7',
                          color: '#ffffff',
                          fontWeight: 800,
                          fontSize: '12.5px',
                          padding: '8px 14px',
                          borderRadius: '8px',
                          border: 'none',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          cursor: 'pointer',
                          opacity: exportandoRecibo !== null || cargandoDetalleRecibo ? 0.65 : 1,
                        }}
                      >
                        <i className={`fa-solid ${exportandoRecibo === 'png' ? 'fa-spinner fa-spin' : 'fa-image'}`}></i>
                        {exportandoRecibo === 'png' ? 'Generando...' : 'Guardar PNG'}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="btn btn-outline"
                    style={{
                      fontWeight: 700,
                      fontSize: '12.5px',
                      padding: '8px 14px',
                      borderRadius: '8px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <i className="fa-solid fa-print"></i> Imprimir
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalRecibo(false)}
                    className="btn btn-outline"
                    style={{
                      fontWeight: 700,
                      fontSize: '12.5px',
                      padding: '8px 16px',
                      borderRadius: '8px',
                    }}
                  >
                    Cerrar
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL ACTUALIZAR TASA BCV (PENDIENTES) */}
      {modalActualizarBcv && (
        <div
          className="modal-overlay"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1050,
            padding: '16px',
          }}
          onClick={() => !actualizandoBcv && setModalActualizarBcv(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '460px',
              background: '#ffffff',
              borderRadius: '16px',
              overflow: 'hidden',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
              border: '1px solid #e2e8f0',
            }}
          >
            {/* Cabecera */}
            <div
              style={{
                background: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
                padding: '16px 20px',
                color: '#ffffff',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <i className="fa-solid fa-arrows-rotate"></i>
                  Actualizar Tasa BCV (Pendientes)
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#fef3c7' }}>
                  Aplica a todas las fincas con estado PENDIENTE de pago
                </p>
              </div>
              <button
                type="button"
                disabled={actualizandoBcv}
                onClick={() => setModalActualizarBcv(false)}
                className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 text-white border-0 flex items-center justify-center text-base cursor-pointer"
                aria-label="Cerrar"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            {/* Cuerpo */}
            <form onSubmit={handleConfirmarActualizarTasaBcv} style={{ padding: '18px 20px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '16px' }}>
                <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '10px 12px' }}>
                  <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#92400e', textTransform: 'uppercase' }}>
                    Tasa BCV Hoy
                  </div>
                  <div style={{ fontSize: '15px', fontWeight: 900, color: '#b45309', marginTop: '2px', fontFamily: 'monospace' }}>
                    Bs. {(tasaBcvActualHoy || Number(preliquidacion[0]?.tasaBCV || 0)).toLocaleString('es-VE', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}
                  </div>
                </div>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '10px 12px' }}>
                  <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#475569', textTransform: 'uppercase' }}>
                    Fincas Pendientes
                  </div>
                  <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a', marginTop: '2px' }}>
                    {pendientes.length} {pendientes.length === 1 ? 'finca' : 'fincas'}
                  </div>
                </div>
              </div>

              <div style={{ marginBottom: '18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label style={{ fontSize: '12.5px', fontWeight: 800, color: '#1e293b' }}>
                    Nueva Tasa BCV a Aplicar (Bs./$) *
                  </label>
                  {tasaBcvActualHoy > 0 && (
                    <button
                      type="button"
                      onClick={() => setNuevaTasaBcvInput(tasaBcvActualHoy.toFixed(4))}
                      style={{
                        fontSize: '11px',
                        fontWeight: 800,
                        color: '#b45309',
                        background: '#fef3c7',
                        border: '1px solid #fde68a',
                        borderRadius: '6px',
                        padding: '2px 8px',
                        cursor: 'pointer',
                      }}
                    >
                      Usar Tasa Hoy
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  step="0.0001"
                  min="0.0001"
                  required
                  autoFocus
                  value={nuevaTasaBcvInput}
                  onChange={(e) => setNuevaTasaBcvInput(e.target.value)}
                  placeholder="Ej: 916.6477"
                  style={{
                    width: '100%',
                    height: '44px',
                    borderRadius: '10px',
                    border: '1.5px solid #f59e0b',
                    padding: '0 12px',
                    fontSize: '16px',
                    fontWeight: 900,
                    fontFamily: 'monospace',
                    color: '#0f172a',
                    background: '#ffffff',
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  type="button"
                  disabled={actualizandoBcv}
                  onClick={() => setModalActualizarBcv(false)}
                  style={{
                    height: '40px',
                    padding: '0 16px',
                    borderRadius: '10px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#475569',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={actualizandoBcv}
                  style={{
                    height: '40px',
                    padding: '0 20px',
                    borderRadius: '10px',
                    border: 'none',
                    background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: actualizandoBcv ? 'wait' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    boxShadow: '0 4px 10px rgba(217, 119, 6, 0.3)',
                  }}
                >
                  <i className={`fa-solid ${actualizandoBcv ? 'fa-spinner fa-spin' : 'fa-check'}`}></i>
                  {actualizandoBcv ? 'Actualizando...' : 'Actualizar Tasa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL REGISTRAR PAGO INDIVIDUAL MEJORADO */}
      {modalPagar && fincaPago && (() => {
        const productor = (fincaPago.propietarioNombre || (fincaPago as any).propietario || (fincaPago as any).Propietario || 'Sin asignar').trim();
        const totalLitros = Number(fincaPago.totalLitros || (fincaPago as any).TotalLitros || 0);
        const litrosVaca = Number(fincaPago.totalLitrosVaca || 0) + Number(fincaPago.totalLitrosAcidos || 0);
        const litrosBufala = Number(fincaPago.totalLitrosBufala || 0);
        const tieneDosLeches = litrosVaca > 0 && litrosBufala > 0;
        const vacaYaPagada = Boolean(fincaPago.esPagadoVaca);
        const bufalaYaPagada = Boolean(fincaPago.esPagadoBufala);
        const esDualServicios = Boolean(fincaPago.trabajaAmbosServicios);
        const precioRuta = Number(fincaPago.precioLitroUSD || 0);
        const precioBufala = Number(fincaPago.precioLitroBufalaUSD || 0);
        const precioTransp = Number(fincaPago.precioTransporteLitroUSD || 0);

        const brutoVacaUSD = Number(fincaPago.totalVacaUSD || 0);
        const brutoBufalaUSD = Number(fincaPago.totalBufalaUSD || 0);
        const brutoTotalUSD = Number(fincaPago.totalBrutoUSD ?? (fincaPago as any).totalUSD ?? (fincaPago as any).TotalUSD ?? (totalLitros * precioRuta));
        const adelantoTotalUSD = Number(fincaPago.totalAdelantosUSD ?? (fincaPago as any).TotalAdelantosUSD ?? 0);
        const tasa = Number(fincaPago.tasaBCV || (fincaPago as any).tasaBcv || (fincaPago as any).TasaBcv || cicloActivo?.tasaBCVCierre || (brutoTotalUSD > 0 && (fincaPago as any).totalBrutoBs ? ((fincaPago as any).totalBrutoBs / brutoTotalUSD) : 1));
        const totalTranspUSD = Number(fincaPago.totalTransporteUSD || (esDualServicios ? totalLitros * precioTransp : 0));
        const totalTranspBs = Number(fincaPago.totalTransporteBs || (totalTranspUSD * tasa));

        const incluirVaca = tieneDosLeches ? (pagarVacaChecked && !vacaYaPagada) : true;
        const incluirBufala = tieneDosLeches ? (pagarBufalaChecked && !bufalaYaPagada) : false;

        let brutoUSD = brutoTotalUSD;
        let adelantoUSD = adelantoTotalUSD;
        if (tieneDosLeches) {
          brutoUSD = (incluirVaca ? brutoVacaUSD : 0) + (incluirBufala ? brutoBufalaUSD : 0);
          // Regla de negocio: los abonos/adelantos aplican siempre a VACA
          adelantoUSD = incluirVaca ? adelantoTotalUSD : 0;
        }
        const netoUSD = Math.max(0, brutoUSD - adelantoUSD);
        const netoBs = tieneDosLeches
          ? Math.round(netoUSD * tasa * 100) / 100
          : Number(fincaPago.totalNetoBs || (fincaPago as any).TotalNetoBs || (netoUSD * tasa));

        const tipoLecheEnviar: string | undefined = tieneDosLeches
          ? (incluirVaca && incluirBufala ? 'AMBOS' : incluirVaca ? 'VACA' : incluirBufala ? 'BUFALA' : undefined)
          : undefined;
        const sinSeleccionLeche = tieneDosLeches && !incluirVaca && !incluirBufala;

        const bancoNom = (fincaPago as any).bancoNombre || (fincaPago as any).BancoNombre || '';
        const numCuenta = (fincaPago as any).numeroCuenta || (fincaPago as any).NumeroCuenta || '';
        const cedula = (fincaPago as any).cedulaRIF || (fincaPago as any).CedulaRIF || '';

        return (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 1100,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(15, 23, 42, 0.72)',
              backdropFilter: 'blur(5px)',
              padding: '16px',
            }}
            onClick={() => setModalPagar(false)}
          >
            <div
              className="content-card"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: '560px',
                maxHeight: '92vh',
                overflowY: 'auto',
                padding: '0',
                borderRadius: '18px',
                background: 'var(--t-card, #ffffff)',
                color: 'var(--t-text, #0f172a)',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
                border: '1px solid var(--t-border, #e2e8f0)',
              }}
            >
              {/* Header corporativo */}
              <div
                style={{
                  padding: '16px 22px',
                  background: 'linear-gradient(135deg, #065f46 0%, #047857 100%)',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ width: '36px', height: '36px', borderRadius: '10px', background: 'rgba(255,255,255,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px' }}>
                    <i className="fa-solid fa-money-bill-wave"></i>
                  </span>
                  <div>
                    <h3 style={{ fontSize: '16px', fontWeight: 800, margin: 0 }}>
                      Registrar Pago de Liquidación
                    </h3>
                    <div style={{ fontSize: '11.5px', color: 'rgba(255,255,255,0.85)' }}>
                      {cicloActivo?.codigo || 'Ciclo Actual'} • Tasa BCV: Bs. {tasa.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalPagar(false)}
                  style={{
                    color: '#ffffff',
                    background: 'rgba(255,255,255,0.18)',
                    border: 'none',
                    width: '32px',
                    height: '32px',
                    borderRadius: '8px',
                    fontSize: '18px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  &times;
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!canEdit || sinSeleccionLeche) return;
                  const cicloId = cicloSeleccionadoId || cicloActivo?.id || 0;
                  const agrupadas: PreliquidacionFincaDto[] =
                    Array.isArray((fincaPago as any)._fincasAgrupadas) && (fincaPago as any)._fincasAgrupadas.length > 1
                      ? (fincaPago as any)._fincasAgrupadas.filter((f: PreliquidacionFincaDto) => !f.pagado)
                      : [];
                  if (agrupadas.length > 0) {
                    try {
                      for (const f of agrupadas) {
                        const fNetoUSD = Number(f.totalNetoUSD ?? 0);
                        const fTasa = Number(f.tasaBCV || tasa || 0);
                        const fNetoBs = Number(f.totalNetoBs || (fNetoUSD * fTasa));
                        await finanzasApi.pagarPreliquidacion({
                          fincaId: f.fincaId,
                          cicloId,
                          referenciaPago,
                          montoUSD: fNetoUSD,
                          montoBs: fNetoBs,
                          tasaBCV: fTasa,
                        });
                      }
                      toast.success(`Pago consolidado registrado para ${agrupadas.length} fincas`);
                      queryClient.invalidateQueries({ queryKey: ['preliquidacion'] });
                      setModalPagar(false);
                      setReferenciaPago('');
                    } catch (err: any) {
                      toast.error(err.response?.data?.message || 'Error al registrar pago consolidado');
                    }
                    return;
                  }
                  pagarMutation.mutate({
                    fincaId: fincaPago.fincaId,
                    cicloId,
                    referenciaPago,
                    montoUSD: netoUSD,
                    montoBs: netoBs,
                    tasaBCV: tasa,
                    tipoLeche: tipoLecheEnviar,
                  });
                }}
              >
                <div style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  {/* Tarjeta Finca y Datos Bancarios */}
                  <div
                    style={{
                      background: 'var(--t-bg, #f8fafc)',
                      border: '1px solid var(--t-border, #e2e8f0)',
                      borderRadius: '12px',
                      padding: '14px 16px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
                      <div>
                        <div style={{ fontWeight: 900, fontSize: '16px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span>{fincaPago.fincaNombre}</span>
                          {esDualServicios && (
                            <span style={{ fontSize: '10px', fontWeight: 800, padding: '2px 7px', borderRadius: '999px', background: '#f3e8ff', color: '#7e22ce', border: '1px solid #d8b4fe' }}>
                              DOBLE SERVICIO
                            </span>
                          )}
                        </div>
                        <div style={{ color: 'var(--t-text-muted, #64748b)', fontSize: '12.5px', marginTop: '2px' }}>
                          <i className="fa-solid fa-user-tie mr-1"></i> {productor} {cedula ? `• ${cedula}` : ''}
                        </div>
                      </div>
                      <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '11.5px', fontWeight: 800, background: '#dbeafe', color: '#1d4ed8', whiteSpace: 'nowrap' }}>
                        {totalLitros.toLocaleString()} Lts
                      </span>
                    </div>

                    {(bancoNom || numCuenta) && (
                      <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px dashed var(--t-border, #cbd5e1)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <div style={{ fontSize: '12px' }}>
                          <span style={{ fontWeight: 700 }}><i className="fa-solid fa-building-columns mr-1 text-indigo-500"></i>{bancoNom || 'Banco'}:</span>{' '}
                          <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{numCuenta || 'Sin cuenta'}</span>
                        </div>
                        {numCuenta && (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(numCuenta);
                              toast.success('Número de cuenta copiado');
                            }}
                            style={{ fontSize: '11px', fontWeight: 700, padding: '3px 8px', borderRadius: '6px', border: '1px solid var(--t-border, #cbd5e1)', background: 'var(--t-card, #ffffff)', color: 'var(--t-text, #0f172a)', cursor: 'pointer' }}
                          >
                            <i className="fa-regular fa-copy mr-1"></i>Copiar
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* DESGLOSE SEPARADO POR SERVICIO PARA FINCA DUAL (RUTA + TRANSPORTE) */}
                  {esDualServicios && (
                    <div
                      style={{
                        borderRadius: '12px',
                        border: '1px solid #d8b4fe',
                        background: '#faf5ff',
                        padding: '12px 14px',
                      }}
                    >
                      <div style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: '#7e22ce', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <i className="fa-solid fa-layer-group"></i> Precios y Montos por Servicio (Separados)
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                        <div style={{ background: '#ffffff', border: '1px solid #bae6fd', borderRadius: '9px', padding: '9px 11px' }}>
                          <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#0369a1' }}>SERVICIO RUTA</div>
                          <div style={{ fontSize: '11.5px', color: '#475569', fontFamily: 'monospace', marginTop: '2px' }}>
                            {totalLitros.toLocaleString()} L × ${precioRuta.toFixed(4)}
                          </div>
                          <div style={{ fontSize: '14px', fontWeight: 900, color: '#0f172a', fontFamily: 'monospace', marginTop: '2px' }}>
                            ${brutoTotalUSD.toFixed(2)}
                          </div>
                        </div>
                        <div style={{ background: '#ffffff', border: '1px solid #d8b4fe', borderRadius: '9px', padding: '9px 11px' }}>
                          <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#7e22ce' }}>SERVICIO TRANSPORTE</div>
                          <div style={{ fontSize: '11.5px', color: '#475569', fontFamily: 'monospace', marginTop: '2px' }}>
                            {totalLitros.toLocaleString()} L × ${precioTransp.toFixed(4)}
                          </div>
                          <div style={{ fontSize: '14px', fontWeight: 900, color: '#7e22ce', fontFamily: 'monospace', marginTop: '2px' }}>
                            ${totalTranspUSD.toFixed(2)}
                          </div>
                          <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#6b21a8', fontFamily: 'monospace' }}>
                            Bs. {totalTranspBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* SELECCIÓN INDEPENDIENTE DE TIPO DE LECHE (VACA / BÚFALA) */}
                  {tieneDosLeches && (
                    <div
                      style={{
                        borderRadius: '12px',
                        border: '1px solid #bae6fd',
                        background: '#f0f9ff',
                        padding: '12px 14px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                      }}
                    >
                      <div style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: '#0369a1', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span><i className="fa-solid fa-cow mr-1"></i> Selecciona qué tipo(s) de leche pagar</span>
                        <span style={{ fontSize: '10px', fontWeight: 700, color: '#64748b' }}>Puedes pagar 1 o ambos</span>
                      </div>

                      {/* Checkbox VACA */}
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '10px',
                          padding: '9px 12px',
                          borderRadius: '9px',
                          background: vacaYaPagada ? '#ecfdf5' : '#ffffff',
                          border: `1.5px solid ${vacaYaPagada ? '#a7f3d0' : incluirVaca ? '#0284c7' : '#cbd5e1'}`,
                          cursor: vacaYaPagada ? 'not-allowed' : 'pointer',
                          opacity: vacaYaPagada ? 0.85 : 1,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                          <input
                            type="checkbox"
                            checked={vacaYaPagada ? true : pagarVacaChecked}
                            disabled={vacaYaPagada}
                            onChange={(e) => setPagarVacaChecked(e.target.checked)}
                            style={{ width: '17px', height: '17px', accentColor: '#0284c7' }}
                          />
                          <div>
                            <div style={{ fontWeight: 800, fontSize: '13px', color: '#0f172a' }}>
                              Leche de Vaca{' '}
                              {vacaYaPagada && (
                                <span style={{ fontSize: '10px', fontWeight: 800, padding: '1px 6px', borderRadius: '999px', background: '#059669', color: '#ffffff', marginLeft: '4px' }}>
                                  PAGADA
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: '11px', color: '#475569', fontFamily: 'monospace' }}>
                              {litrosVaca.toLocaleString()} Lts × ${precioRuta.toFixed(4)}
                              {adelantoTotalUSD > 0 && !vacaYaPagada && (
                                <span style={{ color: '#dc2626', fontWeight: 700, marginLeft: '6px' }}>
                                  (Aplica adelanto -${adelantoTotalUSD.toFixed(2)})
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div style={{ textAlign: 'right', fontFamily: 'monospace' }}>
                          <div style={{ fontWeight: 900, fontSize: '13.5px', color: '#0f172a' }}>${brutoVacaUSD.toFixed(2)}</div>
                        </div>
                      </label>

                      {/* Checkbox BÚFALA */}
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '10px',
                          padding: '9px 12px',
                          borderRadius: '9px',
                          background: bufalaYaPagada ? '#ecfdf5' : '#ffffff',
                          border: `1.5px solid ${bufalaYaPagada ? '#a7f3d0' : incluirBufala ? '#0284c7' : '#cbd5e1'}`,
                          cursor: bufalaYaPagada ? 'not-allowed' : 'pointer',
                          opacity: bufalaYaPagada ? 0.85 : 1,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                          <input
                            type="checkbox"
                            checked={bufalaYaPagada ? true : pagarBufalaChecked}
                            disabled={bufalaYaPagada}
                            onChange={(e) => setPagarBufalaChecked(e.target.checked)}
                            style={{ width: '17px', height: '17px', accentColor: '#0284c7' }}
                          />
                          <div>
                            <div style={{ fontWeight: 800, fontSize: '13px', color: '#0f172a' }}>
                              Leche de Búfala{' '}
                              {bufalaYaPagada && (
                                <span style={{ fontSize: '10px', fontWeight: 800, padding: '1px 6px', borderRadius: '999px', background: '#059669', color: '#ffffff', marginLeft: '4px' }}>
                                  PAGADA
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: '11px', color: '#475569', fontFamily: 'monospace' }}>
                              {litrosBufala.toLocaleString()} Lts × ${precioBufala.toFixed(4)}
                            </div>
                          </div>
                        </div>
                        <div style={{ textAlign: 'right', fontFamily: 'monospace' }}>
                          <div style={{ fontWeight: 900, fontSize: '13.5px', color: '#0f172a' }}>${brutoBufalaUSD.toFixed(2)}</div>
                        </div>
                      </label>
                    </div>
                  )}

                  {/* Desglose Bruto / Adelanto / Neto */}
                  <div style={{ display: 'grid', gridTemplateColumns: adelantoUSD > 0 ? 'repeat(3, 1fr)' : 'repeat(2, 1fr)', gap: '10px' }}>
                    <div style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--t-border, #e2e8f0)', background: 'var(--t-bg, #f8fafc)' }}>
                      <div style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase', color: 'var(--t-text-muted, #64748b)' }}>Bruto USD</div>
                      <div style={{ fontSize: '15px', fontWeight: 800, fontFamily: 'monospace', marginTop: '2px' }}>${brutoUSD.toFixed(2)}</div>
                    </div>
                    {adelantoUSD > 0 && (
                      <div style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid #fecaca', background: '#fef2f2', color: '#b91c1c' }}>
                        <div style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase' }}>(-) Adelanto</div>
                        <div style={{ fontSize: '15px', fontWeight: 800, fontFamily: 'monospace', marginTop: '2px' }}>-${adelantoUSD.toFixed(2)}</div>
                      </div>
                    )}
                    <div style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid #a7f3d0', background: '#ecfdf5', color: '#065f46' }}>
                      <div style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase' }}>Neto a Pagar</div>
                      <div style={{ fontSize: '15px', fontWeight: 900, fontFamily: 'monospace', marginTop: '2px' }}>${netoUSD.toFixed(2)}</div>
                      <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#b45309', fontFamily: 'monospace' }}>
                        Bs. {netoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    </div>
                  </div>

                  {/* Input de Referencia Bancaria */}
                  <div>
                    <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, marginBottom: '6px' }}>
                      Referencia Bancaria / Comprobante de Pago *
                    </label>
                    <input
                      type="text"
                      value={referenciaPago}
                      onChange={(e) => setReferenciaPago(e.target.value)}
                      className="form-input"
                      placeholder="Ej: REF-84920491"
                      style={{ width: '100%', height: '42px', fontWeight: 700, fontSize: '13.5px', borderRadius: '10px' }}
                      required
                      autoFocus
                    />
                  </div>
                </div>

                {/* Footer */}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', padding: '14px 22px', borderTop: '1px solid var(--t-border, #e2e8f0)', background: 'var(--t-bg, #f8fafc)' }}>
                  <button
                    type="button"
                    onClick={() => setModalPagar(false)}
                    className="btn btn-outline"
                    style={{ height: '40px', padding: '0 20px', fontWeight: 700, borderRadius: '10px' }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={pagarMutation.isPending || sinSeleccionLeche}
                    className="btn btn-primary"
                    style={{
                      height: '40px',
                      padding: '0 22px',
                      background: sinSeleccionLeche ? '#94a3b8' : '#047857',
                      borderColor: sinSeleccionLeche ? '#94a3b8' : '#047857',
                      fontWeight: 800,
                      borderRadius: '10px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      border: 'none',
                      color: '#ffffff',
                      cursor: sinSeleccionLeche ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {pagarMutation.isPending ? 'Guardando...' : 'Confirmar Pago'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </section>
  );
};

export default LiquidacionesPage;
