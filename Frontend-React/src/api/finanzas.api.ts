import { getHoyLocalYMD } from '@/utils/fechaLocal';
import apiClient from './client';
import type {
  CicloSemanalDto,
  PreliquidacionFincaDto,
  DetalleDiarioLiquidacionDto,
  TabuladorUsuarioNominaDto,
  GuardarTabuladorUsuarioDto,
  TarifasViajesNominaConfigDto,
  GuardarTarifasViajesNominaDto,
  DetalleViajesSemanaChoferDto,
  AdelantoDto,
  AbonoCompaniaDto,
  PagoPersonalDto,
} from '@/types';

export const finanzasApi = {
  // SEMANAS / CICLOS
  getCiclos: async (): Promise<CicloSemanalDto[]> => {
    const res = await apiClient.get<CicloSemanalDto[]>('/ciclos');
    return Array.isArray(res.data) ? res.data : [];
  },
  getCicloActivo: async (): Promise<CicloSemanalDto> => {
    const res = await apiClient.get<CicloSemanalDto>('/catalogos/ciclo-activo');
    return res.data;
  },
  crearCiclo: async (dto: { codigo: string; fechaInicio: string; fechaFin: string; observaciones?: string; numeroSemana?: number; año?: number }): Promise<{ id: number; message: string }> => {
    const payload = {
      ...dto,
      codigo: dto.codigo || `Semana #${dto.numeroSemana || 1} (${dto.año || new Date().getFullYear()})`,
      fechaInicio: dto.fechaInicio,
      fechaFin: dto.fechaFin,
      observaciones: dto.observaciones || '',
    };
    const res = await apiClient.post('/ciclos', payload);
    return res.data;
  },
  editarCiclo: async (id: number, dto: { codigo: string; fechaInicio: string; fechaFin: string; observaciones?: string }): Promise<{ success: boolean; message: string }> => {
    const res = await apiClient.put(`/ciclos/${id}`, dto);
    return res.data;
  },
  eliminarCiclo: async (id: number): Promise<{ message: string; semanas?: CicloSemanalDto[] }> => {
    const res = await apiClient.delete(`/ciclos/${id}`);
    return res.data;
  },
  generar52Semanas: async (dto: { anio: number; diaInicio: number; diaFin: number; fechaPrimerInicio?: string }): Promise<{ message: string; creadas?: number; totalCreadas?: number }> => {
    const res = await apiClient.post('/ciclos/generar-anual', {
      anio: dto.anio,
      diaInicio: dto.diaInicio,
      diaFin: dto.diaFin,
      fechaPrimerInicio: dto.fechaPrimerInicio || undefined,
    });
    return res.data;
  },
  completar52Semanas: async (anio?: number): Promise<{ message: string; totalCreadas?: number }> => {
    const res = await apiClient.post('/ciclos/completar-52', anio ? { anio } : {});
    return res.data;
  },
  validarActivacionCiclo: async (id: number): Promise<any> => {
    const res = await apiClient.get(`/ciclos/${id}/validar-activacion`).catch(() => ({ data: null }));
    return res.data;
  },
  activarCiclo: async (id: number, stockInicialPersonalizado?: number): Promise<{ success: boolean; message: string }> => {
    const body = stockInicialPersonalizado !== undefined ? { stockInicialPersonalizado } : {};
    const res = await apiClient.post(`/ciclos/${id}/activar`, body);
    return res.data;
  },
  getResumenCierreCiclo: async (id: number): Promise<any> => {
    const res = await apiClient.get(`/ciclos/${id}/resumen-cierre`).catch(() => ({ data: null }));
    return res.data;
  },
  cerrarCiclo: async (id: number, stockFinalTanques: number, tasaBCV?: number): Promise<{ success: boolean; message: string }> => {
    const res = await apiClient.post(`/ciclos/${id}/cerrar`, { stockFinalTanques, tasaBCV });
    return res.data;
  },
  reabrirCiclo: async (id: number, motivo: string): Promise<{ success: boolean; message: string }> => {
    const res = await apiClient.post(`/ciclos/${id}/reabrir`, { motivo });
    return res.data;
  },

  // PRELIQUIDACIÓN & LIQUIDACIÓN
  getPreliquidacion: async (cicloId?: number): Promise<PreliquidacionFincaDto[]> => {
    const params: Record<string, any> = {};
    if (cicloId) params.cicloId = cicloId;
    const res = await apiClient.get<any[]>('/catalogos/preliquidacion', { params });
    const rawList = Array.isArray(res.data) ? res.data : [];
    return rawList.map((p) => {
      const propietario = p.propietarioNombre || p.propietario || p.Propietario || '';
      const tasa = Number(p.tasaBCV || p.tasaBcv || p.TasaBcv || 1);
      const totalLitros = Number(p.totalLitros || p.TotalLitros || 0);
      const precioLitro = Number(p.precioLitroUSD || p.PrecioLitroUSD || 0);
      const backendUSD = Number(p.totalUSD ?? p.TotalUSD ?? 0);
      const brutoUSD = Number(
        p.totalBrutoUSD && Number(p.totalBrutoUSD) > 0
          ? p.totalBrutoUSD
          : backendUSD > 0
          ? backendUSD
          : totalLitros * precioLitro
      );
      const adelantoUSD = Number(p.totalAdelantosUSD ?? p.TotalAdelantosUSD ?? 0);
      const netoUSD = Number(
        p.totalNetoUSD !== undefined && p.totalNetoUSD !== null && Number(p.totalNetoUSD) > 0
          ? p.totalNetoUSD
          : Math.max(0, brutoUSD - adelantoUSD)
      );
      const backendNetoBs = Number(p.totalNetoBs ?? p.paidTotalNetoBs ?? p.PaidTotalNetoBs ?? 0);
      const netoBs = Number(backendNetoBs > 0 ? backendNetoBs : netoUSD * tasa);
      const brutoBs = Number(p.totalBrutoBs ?? p.paidTotalBrutoBs ?? (brutoUSD * tasa));
      const adelantoBs = Number(p.totalAdelantosBs ?? p.paidTotalAdelantosBs ?? (adelantoUSD * tasa));

      return {
        ...p,
        fincaId: Number(p.fincaId || p.FincaId),
        fincaCodigo: p.fincaCodigo || p.FincaCodigo || undefined,
        fincaNombre: p.fincaNombre || p.FincaNombre || 'Finca',
        propietarioId: Number(p.propietarioId || p.PropietarioId || 0),
        propietario,
        propietarioNombre: propietario,
        bancoNombre: p.bancoNombre || p.BancoNombre || p.propietarioBancoNombre || '',
        numeroCuenta: p.numeroCuenta || p.NumeroCuenta || p.propietarioNumeroCuenta || '',
        pagoMovil: p.pagoMovil || p.PagoMovil || '',
        cedulaRif: p.cedulaRIF || p.cedulaRif || p.CedulaRIF || '',
        totalLitros,
        totalLitrosVaca: Number(p.totalLitrosVaca ?? p.TotalLitrosVaca ?? 0),
        totalLitrosBufala: Number(p.totalLitrosBufala ?? p.TotalLitrosBufala ?? 0),
        totalLitrosAcidos: Number(p.totalLitrosAcidos ?? p.TotalLitrosAcidos ?? 0),
        tieneDosTiposLeche: Boolean(p.tieneDosTiposLeche ?? p.TieneDosTiposLeche),
        trabajaAmbosServicios: Boolean(p.trabajaAmbosServicios ?? p.TrabajaAmbosServicios),
        precioLitroUSD: precioLitro,
        precioLitroBufalaUSD: Number(p.precioLitroBufalaUSD ?? p.PrecioLitroBufalaUSD ?? p.precioBufalaLitroUSD ?? 0),
        precioLitroAcidaUSD: Number(p.precioLitroAcidaUSD ?? p.PrecioLitroAcidaUSD ?? 0),
        precioTransporteLitroUSD: Number(p.precioTransporteLitroUSD ?? p.PrecioTransporteLitroUSD ?? 0),
        totalTransporteUSD: Number(p.totalTransporteUSD ?? p.TotalTransporteUSD ?? 0),
        totalTransporteBs: Number(p.totalTransporteBs ?? p.TotalTransporteBs ?? 0),
        totalVacaUSD: Number(p.totalVacaUSD ?? p.TotalVacaUSD ?? 0),
        totalBufalaUSD: Number(p.totalBufalaUSD ?? p.TotalBufalaUSD ?? 0),
        totalUSD: brutoUSD,
        totalBrutoUSD: brutoUSD,
        totalBrutoBs: brutoBs,
        totalAdelantosUSD: adelantoUSD,
        totalAdelantosBs: adelantoBs,
        totalNetoUSD: netoUSD,
        totalNetoBs: netoBs,
        tasaBcv: tasa,
        tasaBCV: tasa,
        pagado: Boolean(p.pagado ?? p.esPagado ?? p.EsPagado),
        esPagadoVaca: Boolean(p.esPagadoVaca ?? p.EsPagadoVaca),
        esPagadoBufala: Boolean(p.esPagadoBufala ?? p.EsPagadoBufala),
        esPagadoParcial: Boolean(p.esPagadoParcial ?? p.EsPagadoParcial),
        fechaPago: p.fechaPago || p.FechaPago,
        fechaPagoVaca: p.fechaPagoVaca || p.FechaPagoVaca,
        fechaPagoBufala: p.fechaPagoBufala || p.FechaPagoBufala,
        referenciaPago: p.referenciaPago || p.ReferenciaPago,
      };
    });
  },
  getDetalleDiarioPreliquidacion: async (
    fincaId: number,
    cicloId?: number
  ): Promise<DetalleDiarioLiquidacionDto[]> => {
    const params: Record<string, any> = { fincaId };
    if (cicloId) params.cicloId = cicloId;
    const res = await apiClient.get<DetalleDiarioLiquidacionDto[]>('/catalogos/pre-liquidacion/detalle-diario', {
      params,
    });
    return Array.isArray(res.data) ? res.data : [];
  },
  pagarPreliquidacion: async (dto: { fincaId: number; cicloId: number; referenciaPago: string; montoUSD: number; montoBs: number; tasaBCV: number; tipoLeche?: string }): Promise<{ success: boolean; message: string }> => {
    const res = await apiClient.post('/catalogos/pre-liquidacion/pagar', {
      ...dto,
      observacion: dto.referenciaPago || undefined,
      pagado: true,
    });
    return res.data;
  },
  revertirPagoPreliquidacion: async (dto: { fincaId: number; cicloId: number; observacion?: string; tipoLeche?: string }): Promise<{ success?: boolean; mensaje?: string; message?: string }> => {
    const res = await apiClient.post('/catalogos/pre-liquidacion/pagar', {
      fincaId: dto.fincaId,
      cicloId: dto.cicloId,
      pagado: false,
      observacion: dto.observacion,
      tipoLeche: dto.tipoLeche,
    });
    return res.data;
  },
  actualizarTasaPendientes: async (cicloId: number, nuevaTasa: number): Promise<{ fincasActualizadas?: number; affectedRows?: number; mensaje?: string; message?: string }> => {
    const res = await apiClient.post('/catalogos/pre-liquidacion/actualizar-tasa-pendientes', { cicloId, tasaBcv: nuevaTasa });
    return res.data;
  },

  // ADELANTOS
  getAdelantos: async (tipoEntidad?: string, fincaId?: number, usuarioId?: number): Promise<AdelantoDto[]> => {
    const params: Record<string, any> = {};
    if (tipoEntidad) params.tipoEntidad = tipoEntidad;
    if (fincaId) params.fincaId = fincaId;
    if (usuarioId) params.usuarioId = usuarioId;
    const res = await apiClient.get<AdelantoDto[]>('/adelantos', { params });
    return Array.isArray(res.data) ? res.data : [];
  },
  getAdelantoPorId: async (id: number): Promise<any> => {
    const res = await apiClient.get(`/adelantos/${id}`);
    return res.data;
  },
  crearAdelanto: async (dto: {
    tipoEntidad: string;
    entidadId?: number;
    fincaId?: number;
    usuarioId?: number;
    companiaId?: number;
    montoTotalUSD: number;
    numeroCuotas: number;
    semanaOperativaIdInicio?: number;
    observaciones?: string;
    cuotasPersonalizadas?: { semanaOperativaId: number; cuotaPactadaUSD: number }[];
    [key: string]: any;
  }): Promise<any> => {
    const res = await apiClient.post('/adelantos', dto);
    return res.data;
  },
  actualizarCuota: async (cuotaId: number, dto: any): Promise<{ message: string }> => {
    const res = await apiClient.put(`/adelantos/cuotas/${cuotaId}`, dto);
    return res.data;
  },
  posponerCuota: async (cuotaId: number, semanaDestinoOrDto: any, motivo?: string): Promise<{ message: string }> => {
    let payload: any = {};
    if (typeof semanaDestinoOrDto === 'object' && semanaDestinoOrDto !== null) {
      payload = semanaDestinoOrDto;
    } else {
      payload = {
        semanaOperativaIdDestino: semanaDestinoOrDto,
        motivo,
      };
    }
    const res = await apiClient.post(`/adelantos/cuotas/${cuotaId}/posponer`, payload);
    return res.data;
  },
  dividirCuota: async (cuotaId: number, dto: any): Promise<{ success: boolean; message: string }> => {
    const payload = {
      montoDescontarUSD: dto.montoDescontarUSD ?? dto.montoCobrarActual ?? 0,
      semanaOperativaIdDestino: dto.semanaOperativaIdDestino ?? dto.cicloDestinoId ?? 0,
      motivo: dto.motivo,
      ...dto,
    };
    const res = await apiClient.post(`/adelantos/cuotas/${cuotaId}/dividir`, payload);
    return res.data;
  },
  reestructurarCuotas: async (id: number, dto: any): Promise<{ message: string }> => {
    const payload = {
      numeroCuotas: dto.numeroCuotas ?? dto.nuevasCuotas ?? 1,
      semanaOperativaIdInicio: dto.semanaOperativaIdInicio ?? dto.cicloInicialId ?? 0,
      ...dto,
    };
    const res = await apiClient.post(`/adelantos/${id}/reestructurar-cuotas`, payload);
    return res.data;
  },
  actualizarTasaActivos: async (tipoEntidadOrDto: any, tasaBcv?: number): Promise<{ success: boolean; message: string; actualizados?: number }> => {
    const payload = typeof tipoEntidadOrDto === 'object' && tipoEntidadOrDto !== null
      ? tipoEntidadOrDto
      : { tipoEntidad: tipoEntidadOrDto, tasaBcv };
    const res = await apiClient.post('/adelantos/actualizar-tasa-activos', payload);
    return res.data;
  },
  getAbonos: async (tipoEntidadOrParams?: any, cicloId?: number): Promise<any[]> => {
    let params: Record<string, any> = {};
    if (typeof tipoEntidadOrParams === 'object' && tipoEntidadOrParams !== null) {
      params = tipoEntidadOrParams;
    } else {
      if (tipoEntidadOrParams) params.tipoEntidad = tipoEntidadOrParams;
      if (cicloId) params.cicloId = cicloId;
    }
    const res = await apiClient.get<any[]>('/adelantos/abonos', { params });
    return Array.isArray(res.data) ? res.data : [];
  },
  registrarAbonoDirecto: async (dto: any): Promise<{ success: boolean; message: string }> => {
    const payload = {
      adelantoId: dto.adelantoId,
      cuotaId: dto.cuotaId,
      montoAbonoUSD: dto.montoAbonoUSD ?? dto.montoUSD ?? 0,
      numeroReferencia: dto.numeroReferencia ?? dto.referenciaBancaria,
      notas: dto.notas ?? dto.observaciones,
      ...dto,
    };
    const res = await apiClient.post('/adelantos/abonos/directo', payload);
    return res.data;
  },
  amortizarAdelanto: async (id: number, montoUSD: number): Promise<{ success: boolean; message: string }> => {
    const res = await apiClient.post('/adelantos/abonos/directo', {
      adelantoId: id,
      montoAbonoUSD: montoUSD,
      notas: 'Amortización directa desde módulo de Adelantos',
    });
    return res.data;
  },
  eliminarAdelanto: async (id: number): Promise<{ success: boolean; message: string }> => {
    const res = await apiClient.delete(`/adelantos/${id}`);
    return res.data;
  },

  // ABONOS COMPAÑÍAS
  getAbonosCompanias: async (companiaId?: number): Promise<AbonoCompaniaDto[]> => {
    const params: Record<string, any> = {};
    if (companiaId) params.companiaId = companiaId;
    const res = await apiClient.get<AbonoCompaniaDto[]>('/catalogos/companias/abonos', { params }).catch(() => ({ data: [] }));
    return Array.isArray(res.data) ? res.data : [];
  },
  crearAbonoCompania: async (dto: {
    companiaId: number;
    fecha?: string;
    montoUSD: number;
    montoBs?: number;
    tasaBcv?: number;
    referenciaBancaria?: string;
    bancoId?: number;
    controlCompaniaId?: number;
    fechaLecheAbonada?: string;
    litrosAbonados?: number;
    observaciones?: string;
    tipoPago?: string;
  }): Promise<{ id: number; message: string }> => {
    const res = await apiClient.post('/catalogos/companias/abonos', dto);
    return res.data;
  },
  getResumenCobranzasCompanias: async (): Promise<any[]> => {
    const res = await apiClient.get<any[]>('/catalogos/companias/resumen-cobranzas').catch(() => ({ data: [] }));
    return Array.isArray(res.data) ? res.data : [];
  },

  // PAGOS PERSONAL & CHOFERES
  getPagosPersonal: async (usuarioId?: number): Promise<PagoPersonalDto[]> => {
    const params: Record<string, any> = {};
    if (usuarioId) params.usuarioId = usuarioId;
    const res = await apiClient.get<PagoPersonalDto[]>('/pagos-usuarios', { params });
    return Array.isArray(res.data) ? res.data : [];
  },
  crearPagoPersonal: async (dto: {
    usuarioId: number;
    cicloId?: number;
    fecha?: string;
    fechaPago?: string;
    montoUSD?: number;
    totalBrutoUSD?: number;
    totalAdelantosUSD?: number;
    totalNetoUSD?: number;
    tipoPago?: string;
    tipoBeneficiario?: string;
    descripcion?: string;
    observaciones?: string;
    referenciaBancaria?: string;
    numeroReferencia?: string;
    cuotasAdelantoIds?: number[];
  }): Promise<{ id: number; message: string }> => {
    const bruto = dto.totalBrutoUSD ?? dto.montoUSD ?? 0;
    const adelantos = dto.totalAdelantosUSD ?? 0;
    const neto = dto.totalNetoUSD ?? Math.max(0, Number((bruto - adelantos).toFixed(2)));
    const payload = {
      usuarioId: dto.usuarioId,
      cicloId: dto.cicloId ?? undefined,
      tipoBeneficiario: dto.tipoBeneficiario || 'CHOFER',
      fechaPago: dto.fechaPago || dto.fecha || getHoyLocalYMD(),
      montoFijoUSD: bruto,
      totalBrutoUSD: bruto,
      totalAdelantosUSD: adelantos,
      totalNetoUSD: neto,
      estadoPago: 'PAGADO',
      metodoPago: 'TRANSFERENCIA',
      numeroReferencia: dto.numeroReferencia ?? dto.referenciaBancaria ?? '',
      observaciones: dto.observaciones ?? dto.descripcion ?? '',
      cuotasAdelantoIds: dto.cuotasAdelantoIds ?? [],
    };
    const res = await apiClient.post('/pagos-usuarios', payload);
    return res.data;
  },
  getTabuladorNomina: async (desde?: string, hasta?: string): Promise<TabuladorUsuarioNominaDto[]> => {
    const params: Record<string, any> = {};
    if (desde) params.desde = desde;
    if (hasta) params.hasta = hasta;
    const res = await apiClient.get<TabuladorUsuarioNominaDto[]>('/pagos-usuarios/tabulador', { params });
    return Array.isArray(res.data) ? res.data : [];
  },
  guardarTabuladorUsuario: async (
    usuarioId: number,
    dto: GuardarTabuladorUsuarioDto
  ): Promise<{ success: boolean; message: string }> => {
    const res = await apiClient.put(`/pagos-usuarios/tabulador/${usuarioId}`, dto);
    return res.data;
  },
  getTarifasViajesDefecto: async (): Promise<TarifasViajesNominaConfigDto> => {
    const res = await apiClient.get<TarifasViajesNominaConfigDto>('/pagos-usuarios/tarifas-viajes');
    return res.data;
  },
  guardarTarifasViajesDefecto: async (
    dto: GuardarTarifasViajesNominaDto
  ): Promise<{ success: boolean; message: string }> => {
    const res = await apiClient.put('/pagos-usuarios/tarifas-viajes', dto);
    return res.data;
  },
  getDetalleViajesSemanaChofer: async (
    usuarioId: number,
    cicloId?: number
  ): Promise<DetalleViajesSemanaChoferDto> => {
    const params: Record<string, any> = { usuarioId };
    if (cicloId) params.cicloId = cicloId;
    const res = await apiClient.get<DetalleViajesSemanaChoferDto>('/pagos-usuarios/viajes-semana', { params });
    return res.data;
  },
};

