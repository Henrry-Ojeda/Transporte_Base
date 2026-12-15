import apiClient from './client';

export interface WhatsAppInstanciaDto {
  id: number;
  instanceName: string;
  numeroTelefono?: string | null;
  estadoConexion: 'CONECTADO' | 'CONECTANDO' | 'DESCONECTADO' | 'NO_CONFIGURADO' | string;
  activo: boolean;
  ultimaConexion?: string | null;
  evolutionConfigurado: boolean;
  mensajeEstado?: string | null;
}

export interface WhatsAppQrResponseDto {
  instanceName: string;
  numeroTelefono?: string | null;
  estadoConexion: string;
  qrBase64?: string | null;
  pairingCode?: string | null;
  mensaje?: string | null;
}

export interface WhatsAppGrupoDisponibleDto {
  jid: string;
  nombre: string;
  participantesCount: number;
  yaVinculado: boolean;
  grupoGastoVinculadoId?: number | null;
}

export interface GrupoGastoDto {
  id: number;
  nombre: string;
  whatsAppGroupJid?: string | null;
  whatsAppGroupNombre?: string | null;
  limiteDiarioUSD: number;
  limiteSemanalUSD?: number | null;
  alertaPorcentaje: number;
  accionExceso: 'ALERTA_ADMIN' | 'PENDIENTE_APROBACION' | string;
  exigirFoto: boolean;
  responderEnGrupo: boolean;
  incluirEnPyL: boolean;
  activo: boolean;
  createdAt: string;
  modifiedAt?: string | null;
  gastoHoyUSD: number;
  porcentajeHoy: number;
  gastoSemanaUSD: number;
  cantidadGastosHoy: number;
  miembroEnWhatsApp?: boolean | null;
}

export interface GuardarGrupoGastoDto {
  nombre: string;
  whatsAppGroupJid?: string | null;
  whatsAppGroupNombre?: string | null;
  limiteDiarioUSD: number;
  limiteSemanalUSD?: number | null;
  alertaPorcentaje: number;
  accionExceso: string;
  exigirFoto: boolean;
  responderEnGrupo: boolean;
  incluirEnPyL: boolean;
  activo: boolean;
}

export interface CategoriaGastoDto {
  id: number;
  nombre: string;
  color: string;
  activo: boolean;
}

export interface GastoOperativoDto {
  id: number;
  grupoGastoId: number;
  grupoNombre: string;
  categoriaId?: number | null;
  categoriaNombre?: string | null;
  categoriaColor?: string | null;
  cicloId?: number | null;
  fecha: string;
  descripcion: string;
  proveedor?: string | null;
  numeroFactura?: string | null;
  montoOriginal: number;
  monedaOriginal: 'USD' | 'BS' | string;
  tasaBcvAplicada: number;
  montoUSD: number;
  montoBs: number;
  fotoComprobante?: string | null;
  reportadoPorNombre?: string | null;
  reportadoPorTelefono?: string | null;
  origen: string;
  estado: 'APROBADO' | 'PENDIENTE_REVISION' | 'EXCEDE_LIMITE' | 'POSIBLE_DUPLICADO' | 'RECHAZADO' | string;
  whatsAppMessageId?: string | null;
  confianzaIA?: number | null;
  observacionAdmin?: string | null;
  itemsJson?: string | null;
  createdAt: string;
}

export interface GastoItemDetalleDto {
  cantidad: number;
  descripcion: string;
  precioUnitario?: number | null;
  subtotal: number;
  moneda?: string | null;
}

export interface CrearGastoManualDto {
  grupoGastoId: number;
  categoriaId?: number | null;
  fecha?: string;
  descripcion: string;
  proveedor?: string | null;
  numeroFactura?: string | null;
  montoOriginal: number;
  monedaOriginal: 'USD' | 'BS';
  montoUsdUsuario?: number | null;
  fotoComprobante?: string | null;
  observacionAdmin?: string | null;
}

export interface EditarGastoDto {
  grupoGastoId: number;
  categoriaId?: number | null;
  fecha?: string;
  descripcion: string;
  proveedor?: string | null;
  numeroFactura?: string | null;
  montoOriginal: number;
  monedaOriginal: 'USD' | 'BS';
  montoUsdUsuario?: number | null;
  estado?: string;
  observacionAdmin?: string | null;
}

export interface ResumenGastosDto {
  totalPeriodoUSD: number;
  totalPeriodoBs: number;
  totalHoyUSD: number;
  cantidadGastos: number;
  cantidadPendientes: number;
  cantidadExcedidos: number;
  cantidadDuplicados: number;
  porGrupo: Array<{
    grupoGastoId: number;
    grupoNombre: string;
    limiteDiarioUSD: number;
    limiteSemanalUSD?: number | null;
    totalUSD: number;
    totalBs: number;
    gastoHoyUSD: number;
    cantidad: number;
  }>;
  porCategoria: Array<{
    categoriaId?: number | null;
    categoriaNombre: string;
    color: string;
    totalUSD: number;
    cantidad: number;
  }>;
  porPersona: Array<{
    nombre: string;
    telefono?: string | null;
    totalUSD: number;
    cantidad: number;
  }>;
  serieDiaria: Array<{
    fecha: string;
    totalUSD: number;
    cantidad: number;
  }>;
}

export const gastosOperativosApi = {
  // 1. Conexión WhatsApp
  getEstadoWhatsApp: async (): Promise<WhatsAppInstanciaDto> => {
    const res = await apiClient.get<WhatsAppInstanciaDto>('/gastos-operativos/whatsapp/estado');
    return res.data;
  },
  conectarWhatsApp: async (numeroTelefono: string): Promise<WhatsAppQrResponseDto> => {
    const res = await apiClient.post<WhatsAppQrResponseDto>('/gastos-operativos/whatsapp/conectar', { numeroTelefono });
    return res.data;
  },
  getQrWhatsApp: async (): Promise<WhatsAppQrResponseDto> => {
    const res = await apiClient.get<WhatsAppQrResponseDto>('/gastos-operativos/whatsapp/qr');
    return res.data;
  },
  cambiarNumeroWhatsApp: async (numeroTelefono: string): Promise<WhatsAppQrResponseDto> => {
    const res = await apiClient.post<WhatsAppQrResponseDto>('/gastos-operativos/whatsapp/cambiar-numero', { numeroTelefono });
    return res.data;
  },
  desconectarWhatsApp: async (): Promise<{ message: string }> => {
    const res = await apiClient.post<{ message: string }>('/gastos-operativos/whatsapp/desconectar');
    return res.data;
  },
  getGruposDisponiblesWhatsApp: async (): Promise<WhatsAppGrupoDisponibleDto[]> => {
    const res = await apiClient.get<WhatsAppGrupoDisponibleDto[]>('/gastos-operativos/whatsapp/grupos-disponibles');
    return Array.isArray(res.data) ? res.data : [];
  },

  // 2. Grupos y Límites
  getGrupos: async (fecha?: string, verificarMiembroWa = false): Promise<GrupoGastoDto[]> => {
    const params: Record<string, any> = {};
    if (fecha) params.fecha = fecha;
    if (verificarMiembroWa) params.verificarMiembroWa = true;
    const res = await apiClient.get<GrupoGastoDto[]>('/gastos-operativos/grupos', { params });
    return Array.isArray(res.data) ? res.data : [];
  },
  crearGrupo: async (dto: GuardarGrupoGastoDto): Promise<{ id: number; message: string }> => {
    const res = await apiClient.post('/gastos-operativos/grupos', dto);
    return res.data;
  },
  actualizarGrupo: async (id: number, dto: GuardarGrupoGastoDto): Promise<{ message: string }> => {
    const res = await apiClient.put(`/gastos-operativos/grupos/${id}`, dto);
    return res.data;
  },
  eliminarGrupo: async (id: number): Promise<{ message: string }> => {
    const res = await apiClient.delete(`/gastos-operativos/grupos/${id}`);
    return res.data;
  },

  // 3. Categorías
  getCategorias: async (): Promise<CategoriaGastoDto[]> => {
    const res = await apiClient.get<CategoriaGastoDto[]>('/gastos-operativos/categorias');
    return Array.isArray(res.data) ? res.data : [];
  },
  crearCategoria: async (dto: { nombre: string; color: string; activo?: boolean }): Promise<{ id: number; message: string }> => {
    const res = await apiClient.post('/gastos-operativos/categorias', { ...dto, activo: dto.activo ?? true });
    return res.data;
  },
  eliminarCategoria: async (id: number): Promise<{ message: string }> => {
    const res = await apiClient.delete(`/gastos-operativos/categorias/${id}`);
    return res.data;
  },

  // 4. Libro de Gastos y Análisis
  getGastos: async (filtros?: {
    fechaDesde?: string;
    fechaHasta?: string;
    grupoGastoId?: number;
    categoriaId?: number;
    estado?: string;
    cicloId?: number;
    busqueda?: string;
  }): Promise<GastoOperativoDto[]> => {
    const res = await apiClient.get<GastoOperativoDto[]>('/gastos-operativos', { params: filtros || {} });
    return Array.isArray(res.data) ? res.data : [];
  },
  getResumen: async (filtros?: {
    fechaDesde?: string;
    fechaHasta?: string;
    cicloId?: number;
    grupoGastoId?: number;
  }): Promise<ResumenGastosDto> => {
    const res = await apiClient.get<ResumenGastosDto>('/gastos-operativos/resumen', { params: filtros || {} });
    return res.data;
  },
  crearGastoManual: async (dto: CrearGastoManualDto): Promise<{ id: number; montoUSD: number; montoBs: number; estado: string; excedeLimite: boolean; message: string }> => {
    const res = await apiClient.post('/gastos-operativos', dto);
    return res.data;
  },
  editarGasto: async (id: number, dto: EditarGastoDto): Promise<{ message: string; montoUSD: number; montoBs: number }> => {
    const res = await apiClient.put(`/gastos-operativos/${id}`, dto);
    return res.data;
  },
  cambiarEstadoGasto: async (id: number, estado: string, observacionAdmin?: string): Promise<{ message: string }> => {
    const res = await apiClient.put(`/gastos-operativos/${id}/estado`, { estado, observacionAdmin });
    return res.data;
  },
  eliminarGasto: async (id: number): Promise<{ message: string }> => {
    const res = await apiClient.delete(`/gastos-operativos/${id}`);
    return res.data;
  },
};
