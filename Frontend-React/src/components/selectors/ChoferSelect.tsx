import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { catalogosApi } from '@/api/catalogos.api';
import { SearchableSelect, type SelectOption } from '@/components/common/SearchableSelect';

interface ChoferSelectProps {
  value: number | string | undefined | null;
  onChange: (value: number, chofer?: any) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  required?: boolean;
  allowClear?: boolean;
  style?: React.CSSProperties;
  className?: string;
  dropDirection?: 'auto' | 'down' | 'up';
}

export const ChoferSelect: React.FC<ChoferSelectProps> = ({
  value,
  onChange,
  placeholder = '-- Seleccionar Conductor / Chofer --',
  searchPlaceholder = 'Buscar chofer por nombre...',
  disabled = false,
  required = false,
  allowClear = true,
  style,
  className,
  dropDirection = 'down',
}) => {
  const { data: choferes = [], isLoading } = useQuery<any[]>({
    queryKey: ['choferes-catalogos'],
    queryFn: () => catalogosApi.getChoferes(),
    staleTime: 1000 * 60 * 5,
  });

  const { data: camiones = [] } = useQuery<any[]>({
    queryKey: ['camiones-catalogos'],
    queryFn: () => catalogosApi.getCamiones(true),
    staleTime: 1000 * 60 * 5,
  });

  const options: SelectOption[] = useMemo(() => {
    const camionPorChofer = new Map<number, any>();
    for (const cam of camiones) {
      const uid = Number(cam?.usuarioId || cam?.choferId || 0);
      if (uid > 0 && !camionPorChofer.has(uid)) {
        camionPorChofer.set(uid, cam);
      }
    }

    const seen = new Set<number>();
    const opts: SelectOption[] = [];
    for (const u of choferes) {
      if (!u || !u.id || seen.has(u.id)) continue;
      const rol = String(u.rol || '').trim().toUpperCase();
      if (rol && rol !== 'CHOFER' && rol !== 'CONDUCTOR') continue;
      seen.add(u.id);
      const cam = camionPorChofer.get(Number(u.id));
      const marcaModelo = cam
        ? String(cam.marcaModelo || [cam.marca, cam.modelo].filter(Boolean).join(' ') || '').trim()
        : '';
      const camionTxt = cam
        ? (marcaModelo ? `${marcaModelo} (${cam.placa})` : cam.placa)
        : '';
      const subParts: string[] = [];
      if (camionTxt) subParts.push(`Camión: ${camionTxt}`);
      if (u.nombreUsuario) subParts.push(`@${u.nombreUsuario}`);
      else if (!camionTxt) subParts.push(`Rol: ${u.rol || 'CHOFER'}`);

      opts.push({
        value: u.id,
        label: u.nombreCompleto || u.nombre || u.nombreUsuario || `Chofer #${u.id}`,
        subLabel: subParts.join(' · ') || undefined,
        badge: cam?.placa || undefined,
      });
    }
    return opts;
  }, [choferes, camiones]);

  const handleChange = (val: string | number) => {
    const num = Number(val) || 0;
    const match = choferes.find((u) => u.id === num);
    onChange(num, match);
  };

  return (
    <SearchableSelect
      options={options}
      value={value ? Number(value) : ''}
      onChange={handleChange}
      placeholder={isLoading ? 'Cargando conductores...' : placeholder}
      searchPlaceholder={searchPlaceholder}
      disabled={disabled || isLoading}
      required={required}
      allowClear={allowClear}
      style={style}
      className={className}
      dropDirection={dropDirection}
    />
  );
};

