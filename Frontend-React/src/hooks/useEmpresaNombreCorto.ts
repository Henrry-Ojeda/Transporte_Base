import { useQuery } from '@tanstack/react-query';
import { catalogosApi } from '@/api/catalogos.api';
import { useAuthStore } from '@/stores/authStore';

/**
 * Resuelve dinámicamente el nombre corto de la empresa (tenant) desde TB_EMPRESA_CONFIG.NombreCorto
 * con fallback automático al Nombre Comercial del tenant (CERO hardcodeo entre Hijos).
 */
export function useEmpresaNombreCorto() {
  const userEmpresaNombre = useAuthStore((s) => s.user?.empresaNombre);

  const { data: empresa } = useQuery({
    queryKey: ['empresa-config'],
    queryFn: () => catalogosApi.getEmpresaConfig(),
    staleTime: 5 * 60 * 1000,
  });

  const rawCorto = String((empresa as any)?.nombreCorto || (empresa as any)?.NombreCorto || '').trim();
  const rawNombre = String(
    (empresa as any)?.nombre || empresa?.nombreEmpresa || userEmpresaNombre || ''
  ).trim();

  const nombreCorto = rawCorto || rawNombre || 'Ruta';

  return {
    nombreCorto,
    nombreCortoUpper: nombreCorto.toUpperCase(),
    labelEntradasPropia: `Entradas ${nombreCorto}`,
    labelEntradasTerceros: 'Entradas Transporte de Terceros',
    labelServicioPropio: nombreCorto,
    labelServicioTerceros: 'Transporte de Terceros',
  };
}
