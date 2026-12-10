import apiClient from './client';

export interface ChatHistoryItemDto {
  role: 'user' | 'model';
  text: string;
}

export interface ChatActionDto {
  label: string;
  ruta: string;
  icono?: string;
}

export interface ChatResponseDto {
  respuesta: string;
  problemasDetectados?: string[];
  sugerencias?: string[];
  acciones?: ChatActionDto[];
  timestamp?: string;
}

export const chatApi = {
  analizar: async (
    mensaje: string,
    rutaActual?: string,
    historial?: ChatHistoryItemDto[]
  ): Promise<ChatResponseDto> => {
    const res = await apiClient.post<ChatResponseDto>(
      '/chat/analizar',
      { mensaje, rutaActual, historial },
      { timeout: 120000 }
    );
    return res.data;
  },

  getSugerencias: async (rutaActual?: string): Promise<string[]> => {
    const res = await apiClient.get<string[]>('/chat/sugerencias', {
      params: rutaActual ? { rutaActual } : undefined,
      timeout: 30000,
    });
    return Array.isArray(res.data) ? res.data : [];
  },
};

export default chatApi;
