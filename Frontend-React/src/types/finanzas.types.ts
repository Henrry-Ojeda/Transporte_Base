export interface CicloSemanalDto {
  id: number;
  codigo?: string;
  numeroSemana: number;
  año: number;
  anio?: number;
  fechaInicio: string;
  fechaFin: string;
  estado: string; // ABIERTO, CERRADO, LIQUIDADO
  totalLitros: number;
  totalMontoUSD: number;
  totalMontoBs: number;
  tasaBCVCierre?: number;
  observaciones?: string;
}

export interface CuotaAdelantoPendienteDto {
  cuotaId: number;
  adelantoId: number;
  numeroCuota: number;
  montoCuotaUSD: number;
  observacion?: string | null;
}

export interface TabuladorUsuarioNominaDto {
  usuarioId: number;
  nombreCompleto: string;
  cedula?: string;
  telefono?: string;
  rol: string;
  esquemaPago: 'SUELDO_FIJO' | 'POR_VIAJES' | 'MIXTO' | string;
  frecuenciaPago: 'Semanal' | 'Quincenal' | 'Mensual' | string;
  sueldoBase: number;
  valorDiaUSD: number;
  tarifaViajeRutaUSD: number;
  tarifaViajeCompaniaUSD: number;
  tarifaPorLitro: number;

  viajesRutaCount: number;
  viajesCompaniaCount: number;
  detalleViajesCompania?: string | null;
  litrosRecolectados: number;
  montoSueldoUSD: number;
  montoViajesRutaUSD: number;
  montoViajesCompaniaUSD: number;
  montoPorLitrosUSD: number;
  totalSugeridoUSD: number;
  totalPagadoPeriodoUSD: number;

  adelantoPendienteTotalUSD: number;
  cuotaAdelantoSugeridaUSD: number;
  totalNetoSugeridoUSD: number;
  cuotasPendientes: CuotaAdelantoPendienteDto[];
}

export interface GuardarTabuladorUsuarioDto {
  esquemaPago: 'SUELDO_FIJO' | 'POR_VIAJES' | 'MIXTO';
  frecuenciaPago: 'Semanal' | 'Quincenal' | 'Mensual';
  sueldoBase: number;
  valorDiaUSD: number;
  tarifaViajeRutaUSD: number;
  tarifaViajeCompaniaUSD: number;
  tarifaPorLitro: number;
}

export interface TarifaRutaItemDto {
  rutaLogisticaId: number;
  nombre: string;
  tarifaUSD: number;
}

export interface TarifaCompaniaItemDto {
  companiaId: number;
  nombre: string;
  tarifaUSD: number;
}

export interface TarifasViajesNominaConfigDto {
  tarifaRutaDefectoUSD: number;
  tarifaCompaniaDefectoUSD: number;
  tarifasPorRuta: TarifaRutaItemDto[];
  tarifasPorCompania: TarifaCompaniaItemDto[];
}

export interface GuardarTarifasViajesNominaDto {
  tarifaRutaDefectoUSD: number;
  tarifaCompaniaDefectoUSD: number;
  tarifasPorRuta: Record<number, number>;
  tarifasPorCompania: Record<number, number>;
}

export interface ViajePagoChoferItemDto {
  tipo: 'RUTA' | 'COMPANIA' | string;
  referenciaId: number;
  fecha: string;
  descripcion: string;
  rutaLogisticaId?: number | null;
  companiaId?: number | null;
  litros: number;
  estado: string;
  tarifaSugeridaUSD: number;
  origenTarifa: string;
}

export interface DetalleViajesSemanaChoferDto {
  usuarioId: number;
  cicloId?: number | null;
  cicloCodigo: string;
  fechaInicio?: string | null;
  fechaFin?: string | null;
  totalViajesRuta: number;
  totalViajesCompania: number;
  totalCalculadoUSD: number;
  viajes: ViajePagoChoferItemDto[];
}

export interface DetalleDiarioLiquidacionDto {
  fecha: string;
  litrosVaca: number;
  litrosBufala: number;
  litrosAcida: number;
  precioVacaUSD: number;
  precioBufalaUSD: number;
  precioAcidaUSD: number;
  subtotalVacaUSD: number;
  subtotalBufalaUSD: number;
  subtotalAcidaUSD: number;
  totalDiaUSD: number;
}

export interface PreliquidacionFincaDto {
  fincaId: number;
  fincaCodigo?: string;
  fincaNombre: string;
  propietarioId: number;
  propietarioNombre: string;
  bancoNombre?: string;
  numeroCuenta?: string;
  pagoMovil?: string;
  cedulaRif?: string;
  totalLitros: number;
  totalLitrosVaca?: number;
  totalLitrosBufala?: number;
  totalLitrosAcidos?: number;
  tieneDosTiposLeche?: boolean;
  trabajaAmbosServicios?: boolean;
  precioLitroUSD: number;
  precioLitroBufalaUSD?: number;
  precioLitroAcidaUSD?: number;
  precioTransporteLitroUSD?: number;
  totalTransporteUSD?: number;
  totalTransporteBs?: number;
  totalVacaUSD?: number;
  totalBufalaUSD?: number;
  totalBrutoUSD: number;
  totalAdelantosUSD: number;
  totalNetoUSD: number;
  totalNetoBs: number;
  tasaBCV: number;
  pagado: boolean;
  esPagadoVaca?: boolean;
  esPagadoBufala?: boolean;
  esPagadoParcial?: boolean;
  fechaPago?: string;
  fechaPagoVaca?: string;
  fechaPagoBufala?: string;
  referenciaPago?: string;
}

export interface AdelantoDto {
  id: number;
  tipoEntidad: string;
  fincaId?: number;
  fincaNombre?: string;
  usuarioId?: number;
  usuarioNombre?: string;
  companiaId?: number;
  companiaNombre?: string;
  fecha: string;
  montoUSD: number;
  montoBs?: number;
  tasaBCV?: number;
  motivo?: string;
  amortizado?: boolean;
  montoAmortizadoUSD?: number;
  saldoPendienteUSD?: number;
  montoPagadoUSD?: number;
  montoPendienteUSD?: number;
  estado?: string;
  cuotas?: any[];
  cicloId?: number;
  comprobanteRef?: string;
  createdAt?: string;
}

export interface AbonoCompaniaDto {
  id: number;
  companiaId: number;
  companiaNombre?: string;
  fecha: string;
  montoUSD: number;
  montoBs?: number;
  tasaBCV?: number;
  bancoReceptorId?: number;
  bancoNombre?: string;
  referenciaBancaria: string;
  controlCompaniaId?: number;
  fechaLecheAbonada?: string;
  litrosAbonados?: number;
  observaciones?: string;
  createdAt: string;
}

export interface PagoPersonalDto {
  id: number;
  usuarioId: number;
  usuarioNombre: string;
  rol: string;
  fecha: string;
  montoUSD: number;
  montoBs: number;
  tasaBCV: number;
  tipoPago: string; // SUELDO, COMISION_LITROS, BONO, VIATICOS
  descripcion?: string;
  referenciaBancaria?: string;
  createdAt: string;
}

