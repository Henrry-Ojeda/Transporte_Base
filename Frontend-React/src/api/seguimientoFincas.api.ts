import apiClient from './client';

export interface CategoriaIncidenciaFincaDto {
  id: number;
  nombre: string;
  severidadDefault: 'BAJA' | 'MEDIA' | 'CRITICA' | string;
  colorHex: string;
  orden: number;
  activo: boolean;
}

export interface GuardarCategoriaIncidenciaDto {
  nombre: string;
  severidadDefault: 'BAJA' | 'MEDIA' | 'CRITICA';
  colorHex: string;
  orden: number;
  activo: boolean;
}

export interface SeguimientoFincaItemDto {
  id: number;
  fincaId: number;
  fincaNombre: string;
  propietarioNombre?: string | null;
  propietarioTelefono?: string | null;
  rutaNombre?: string | null;
  controlRutaId?: number | null;
  rutaRecoleccionId?: number | null;
  categoriaId?: number | null;
  categoriaNombre?: string | null;
  categoriaColor?: string | null;
  severidad: 'BAJA' | 'MEDIA' | 'CRITICA' | string;
  estado: 'ABIERTO' | 'EN_SEGUIMIENTO' | 'RESUELTO' | string;
  origen: 'RUTA' | 'MANUAL' | string;
  descripcion?: string | null;
  fotosEvidenciaJson?: string | null;
  fotoComprobante?: string | null;
  litros?: number | null;
  esAcida: boolean;
  tipoLeche?: string | null;
  choferId?: number | null;
  choferNombre?: string | null;
  camionId?: number | null;
  camionPlaca?: string | null;
  fechaReporte: string;
  notaSeguimiento?: string | null;
  notaResolucion?: string | null;
  fotoResolucion?: string | null;
  resueltoPorNombre?: string | null;
  fechaResolucion?: string | null;
  updatedAt?: string | null;
}

export interface RankingFincaProblematicaDto {
  fincaId: number;
  fincaNombre: string;
  propietarioNombre?: string | null;
  propietarioTelefono?: string | null;
  rutaNombre?: string | null;
  totalReportes: number;
  abiertos: number;
  enSeguimiento: number;
  resueltos: number;
  criticos: number;
  conFotos: number;
  lecheAcidaCount: number;
  ultimaFecha: string;
  categoriaFrecuente?: string | null;
}

export interface SeguimientoFincasKpisDto {
  totalObservaciones: number;
  abiertos: number;
  enSeguimiento: number;
  resueltos: number;
  criticosAbiertos: number;
  fincasAfectadas: number;
  fincasReincidentes: number;
  conFotos: number;
}

export interface ResumenSeguimientoFincasDto {
  kpis: SeguimientoFincasKpisDto;
  rankingFincas: RankingFincaProblematicaDto[];
  items: SeguimientoFincaItemDto[];
}

export interface GuardarSeguimientoFincaDto {
  fincaId: number;
  controlRutaId?: number | null;
  rutaRecoleccionId?: number | null;
  categoriaId?: number | null;
  severidad: 'BAJA' | 'MEDIA' | 'CRITICA';
  estado: 'ABIERTO' | 'EN_SEGUIMIENTO' | 'RESUELTO';
  descripcion?: string | null;
  fotosEvidenciaJson?: string | null;
  notaSeguimiento?: string | null;
  notaResolucion?: string | null;
  fotoResolucion?: string | null;
  eliminarFotoResolucion?: boolean;
  fechaReporte?: string | null;
}

export interface FotoEvidenciaItem {
  titulo: string;
  imagen: string;
}

export const parseFotosEvidenciaFinca = (raw?: string | null): FotoEvidenciaItem[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((it: any, idx: number) => ({
        titulo: String(it?.titulo || it?.Titulo || `Evidencia #${idx + 1}`),
        imagen: String(it?.imagen || it?.Imagen || it?.url || '').trim(),
      }))
      .filter((x) => x.imagen.length > 15);
  } catch {
    return [];
  }
};

export const seguimientoFincasApi = {
  getCategorias: async (soloActivas = false): Promise<CategoriaIncidenciaFincaDto[]> => {
    const { data } = await apiClient.get('/seguimiento-fincas/categorias', {
      params: { soloActivas },
    });
    return Array.isArray(data) ? data : [];
  },

  crearCategoria: async (dto: GuardarCategoriaIncidenciaDto): Promise<{ id: number; message: string }> => {
    const { data } = await apiClient.post('/seguimiento-fincas/categorias', dto);
    return data;
  },

  actualizarCategoria: async (id: number, dto: GuardarCategoriaIncidenciaDto): Promise<{ message: string }> => {
    const { data } = await apiClient.put(`/seguimiento-fincas/categorias/${id}`, dto);
    return data;
  },

  eliminarCategoria: async (id: number): Promise<{ message: string }> => {
    const { data } = await apiClient.delete(`/seguimiento-fincas/categorias/${id}`);
    return data;
  },

  getResumen: async (params?: {
    fincaId?: number;
    categoriaId?: number;
    estado?: string;
    severidad?: string;
    choferId?: number;
    fechaInicio?: string;
    fechaFin?: string;
    soloConFotos?: boolean;
  }): Promise<ResumenSeguimientoFincasDto> => {
    const { data } = await apiClient.get('/seguimiento-fincas/resumen', { params });
    return data;
  },

  getHistorialPorFinca: async (
    fincaId: number,
    params?: { fechaInicio?: string; fechaFin?: string }
  ): Promise<SeguimientoFincaItemDto[]> => {
    const { data } = await apiClient.get(`/seguimiento-fincas/finca/${fincaId}`, { params });
    return Array.isArray(data) ? data : [];
  },

  guardarSeguimiento: async (dto: GuardarSeguimientoFincaDto): Promise<{ id: number; message: string }> => {
    const { data } = await apiClient.post('/seguimiento-fincas', dto);
    return data;
  },

  actualizarSeguimiento: async (id: number, dto: GuardarSeguimientoFincaDto): Promise<{ message: string }> => {
    const { data } = await apiClient.put(`/seguimiento-fincas/${id}`, dto);
    return data;
  },

  eliminarSeguimiento: async (id: number): Promise<{ message: string }> => {
    const { data } = await apiClient.delete(`/seguimiento-fincas/${id}`);
    return data;
  },
};
