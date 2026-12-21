import apiClient from './client';
import type { LoginDto, LoginResponseDto, AuthUser, PerfilUsuarioDto, ActualizarPerfilDto } from '@/types';

export const authApi = {
  login: async (credentials: LoginDto): Promise<LoginResponseDto> => {
    const response = await apiClient.post<LoginResponseDto>('/auth/login', credentials);
    return response.data;
  },

  getTenantInfo: async (): Promise<{ codigo: string; nombre: string; logoUrl?: string; modulos: string[] }> => {
    const response = await apiClient.get<{ codigo: string; nombre: string; logoUrl?: string; modulos: string[] }>('/auth/tenant');
    return response.data;
  },

  getMe: async (): Promise<AuthUser> => {
    const response = await apiClient.get<AuthUser>('/auth/me');
    return response.data;
  },

  getPerfil: async (): Promise<PerfilUsuarioDto> => {
    const response = await apiClient.get<PerfilUsuarioDto>('/auth/perfil');
    return response.data;
  },

  updatePerfil: async (dto: ActualizarPerfilDto): Promise<{ success: boolean; message: string }> => {
    const response = await apiClient.put<{ success: boolean; message: string }>('/auth/perfil', dto);
    return response.data;
  },

  generarVinculacion: async (usuarioId: number): Promise<{
    codigo: string;
    fechaExpiracion: string;
    nombreCompleto: string;
    username: string;
    rol: string;
    empresaCodigo: string;
    empresaNombre: string;
  }> => {
    const response = await apiClient.post('/auth/generar-vinculacion', { usuarioId });
    return response.data;
  },

  vincularDispositivo: async (dto: { codigo: string; deviceId?: string; deviceInfo?: string }): Promise<{
    token: string;
    empresaCodigo: string;
    empresaNombre: string;
    empresaLogo?: string;
    id: number;
    username: string;
    nombreCompleto: string;
    rol: string;
    camionId?: number;
    placaCamion?: string;
    capacidadTanqueLitros: number;
    permisos: string[];
    modulosHabilitados: string[];
  }> => {
    const response = await apiClient.post('/auth/vincular-dispositivo', dto);
    return response.data;
  },

  getTwoFactorStatus: async (): Promise<{ enabled: boolean }> => {
    const response = await apiClient.get<{ enabled: boolean }>('/auth/2fa/status');
    return response.data;
  },

  setupTwoFactor: async (): Promise<{ secret: string; otpauthUrl: string }> => {
    const response = await apiClient.post<{ secret: string; otpauthUrl: string }>('/auth/2fa/setup');
    return response.data;
  },

  enableTwoFactor: async (code: string): Promise<{ enabled: boolean; message: string }> => {
    const response = await apiClient.post<{ enabled: boolean; message: string }>('/auth/2fa/enable', { code });
    return response.data;
  },

  disableTwoFactor: async (passwordActual: string, code: string): Promise<{ enabled: boolean; message: string }> => {
    const response = await apiClient.post<{ enabled: boolean; message: string }>('/auth/2fa/disable', {
      passwordActual,
      code,
    });
    return response.data;
  },

  registrarAperturaApp: async (payload: {
    plataforma?: 'WEB' | 'PWA_MOVIL' | 'EXPO_ANDROID';
    appVersion?: string;
    tipoEvento?: 'APERTURA_APP' | 'REANUDACION' | 'LOGIN';
    dispositivo?: string;
    fechaHoraDispositivo?: string;
    lote?: Array<{
      plataforma?: string;
      appVersion?: string;
      tipoEvento?: string;
      dispositivo?: string;
      fechaHoraDispositivo?: string;
    }>;
  }): Promise<{ registrados: number }> => {
    const response = await apiClient.post<{ registrados: number }>('/auth/registrar-apertura', payload);
    return response.data;
  },

  getAccesosApp: async (params?: {
    fechaInicio?: string;
    fechaFin?: string;
    usuarioId?: number;
    plataforma?: string;
  }): Promise<{
    kpis: {
      totalIngresos: number;
      usuariosActivos: number;
      totalExpo: number;
      totalPwa: number;
      totalWeb: number;
    };
    resumenPorUsuario: Array<{
      usuarioId: number;
      username: string;
      nombreCompleto?: string;
      rol?: string;
      totalIngresos: number;
      ingresosExpo: number;
      ingresosPwa: number;
      ingresosWeb: number;
      diasActivos: number;
      ultimoIngreso: string;
      ultimaPlataforma?: string;
      ultimaVersion?: string;
    }>;
    detalle: Array<{
      id: number;
      usuarioId: number;
      username: string;
      nombreCompleto?: string;
      rol?: string;
      plataforma: string;
      appVersion?: string;
      tipoEvento: string;
      dispositivo?: string;
      fechaHoraServidor: string;
      fechaHoraDispositivo?: string;
    }>;
  }> => {
    const response = await apiClient.get('/auth/accesos-app', { params });
    return response.data;
  },
};

