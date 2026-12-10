export type TipoEventoMantenimiento =
  | 'CAMBIO_ACEITE'
  | 'CAUCHOS'
  | 'PREVENTIVO'
  | 'CORRECTIVO'
  | 'MEJORA'
  | 'SINIESTRO_CHOFER';

export type EstadoMantenimiento = 'REPORTADO_CHOFER' | 'EN_TALLER' | 'RESUELTO';

export interface MantenimientoCamionDto {
  id: number;
  camionId: number;
  camionPlaca?: string;
  marcaModelo?: string;
  tipoEvento: TipoEventoMantenimiento | string;
  titulo: string;
  descripcion: string;
  fechaEvento: string;
  odometroKm?: number | null;
  proximoKmSugerido?: number | null;
  proximaFechaSugerida?: string | null;
  tallerOMecanico?: string | null;
  estado: EstadoMantenimiento | string;
  urgencia?: 'BAJA' | 'MEDIA' | 'ALTA' | 'CRITICA' | string;
  fotoUrl?: string | null;
  solucionAplicada?: string | null;
  reportadoPorChoferId?: number | null;
  choferNombre?: string | null;
  costoTotalUSD: number;
  createdAt: string;
}

export interface ReportarIncidenteChoferDto {
  camionId: number;
  categoria?: string;
  titulo: string;
  descripcion: string;
  urgencia?: string;
  odometroKm?: number;
  fotoUrl?: string;
}

export interface ActualizarEstadoIncidenteDto {
  estado: string;
  tallerOMecanico?: string;
  costoTotalUSD?: number;
  solucionAplicada?: string;
}

export interface CrearMantenimientoCamionDto {
  camionId: number;
  tipoEvento: string;
  titulo: string;
  descripcion: string;
  fechaEvento: string;
  odometroKm?: number | null;
  proximoKmSugerido?: number | null;
  proximaFechaSugerida?: string | null;
  tallerOMecanico?: string | null;
  estado: string;
  costoTotalUSD: number;
}

export interface AlertaPreventivaDto {
  camionId: number;
  placa: string;
  marcaModelo: string;
  odometroActualKm: number;
  choferNombre?: string | null;
  ultimoMantenimientoId?: number | null;
  tipoEvento?: string | null;
  titulo?: string | null;
  ultimoKmRealizado?: number | null;
  proximoKmSugerido?: number | null;
  proximaFechaSugerida?: string | null;
  kmRestantes?: number | null;
  diasRestantes?: number | null;
}

export interface EvaluacionCamionFlotaDto {
  camionId: number;
  placa: string;
  marcaModelo: string;
  anio?: number | null;
  capacidadLitros: number;
  estado: string;
  activo: boolean;
  choferNombre?: string | null;

  totalViajes: number;
  viajesUltimos90Dias: number;
  totalLitrosTransportados: number;

  odometroActualKm: number;
  kmRecorridosRegistrados: number;

  totalLitrosCombustible: number;
  litrosCombustible90Dias: number;
  despachosCombustible: number;
  costoCombustibleUSD: number;
  litrosPorViaje: number;
  kmPorLitro: number;

  totalAceiteUnidades: number;
  aceiteUltimos90Dias: number;
  retirosAceiteCount: number;
  cambiosAceiteCount: number;
  costoAceiteUSD: number;

  totalEventosMantenimiento: number;
  eventosCorrectivos: number;
  eventosPreventivos: number;
  eventosEnTallerActivos: number;
  diasEnTaller: number;
  fallasRepetidasCount: number;
  problemasRepetidos?: string | null;
  costoMantenimientoUSD: number;
  costoMantenimientoPorViajeUSD: number;
  ultimoMantenimientoFecha?: string | null;
  ultimoMantenimientoTitulo?: string | null;

  puntajeSalud: number;
  recomendacion: 'CONSERVAR' | 'MONITOREAR' | 'EVALUAR_VENTA' | string;
  factoresAlerta: string[];
}

