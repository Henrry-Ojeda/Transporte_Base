import type { ControlRutaDto } from '@/types';

/**
 * Detecta de forma inteligente y dinámica si una compañía o nombre de destino
 * corresponde a la Planta / Receptoría Principal del sistema SaaS
 * (ej: Lácteos Campo Verde, Vergel Carrillo, Silos de Recepción, Planta Matriz, etc.)
 */
export const esReceptoriaPrincipal = (nombreOCompania: any): boolean => {
  if (!nombreOCompania) return false;
  let nom = '';
  if (typeof nombreOCompania === 'string') {
    nom = nombreOCompania.toUpperCase().trim();
  } else if (typeof nombreOCompania === 'object') {
    nom = String(
      nombreOCompania.nombre ||
      nombreOCompania.nombreCompania ||
      nombreOCompania.companiaNombre ||
      nombreOCompania.nombreCompaniaDestino ||
      ''
    ).toUpperCase().trim();
    if (
      nombreOCompania.esPrincipal === true ||
      nombreOCompania.EsPrincipal === true ||
      nombreOCompania.esPrincipal === 1 ||
      nombreOCompania.EsPrincipal === 1 ||
      nombreOCompania.esReceptoria === true
    ) {
      return true;
    }
    if (
      nombreOCompania.esPrincipal === false ||
      nombreOCompania.EsPrincipal === false ||
      nombreOCompania.esPrincipal === 0 ||
      nombreOCompania.EsPrincipal === 0
    ) {
      return nom.includes('RECEPTORIA') || nom.includes('RECEPTORÍA') || nom.includes('PLANTA PRINCIPAL');
    }
  }
  if (!nom) return false;

  return (
    nom.includes('RECEPTORIA') ||
    nom.includes('RECEPTORÍA') ||
    nom.includes('PLANTA PRINCIPAL') ||
    nom.includes('MATRIZ') ||
    nom.includes('SILO')
  );
};

export function getPermisosTipoLecheFinca(finca: any): {
  permiteVaca: boolean;
  permiteBufala: boolean;
  defaultTipo: 'VACA' | 'BUFALA';
  esDual: boolean;
} {
  if (!finca) return { permiteVaca: true, permiteBufala: true, defaultTipo: 'VACA', esDual: true };
  const tipo = String(finca.tipoLeche || finca.TipoLeche || finca.tipo_leche || '').toUpperCase().trim();
  const dual =
    Boolean(finca.tieneDosTiposLeche || finca.TieneDosTiposLeche || Number(finca.tiene_dos_tipos_leche || 0) === 1) ||
    tipo.includes('AMBO') ||
    tipo.includes('AMBA') ||
    tipo.includes('DUAL') ||
    (tipo.includes('VACA') && tipo.includes('BUFAL'));
  if (dual) {
    return { permiteVaca: true, permiteBufala: true, defaultTipo: 'VACA', esDual: true };
  }
  if (tipo.includes('BUFAL')) {
    return { permiteVaca: false, permiteBufala: true, defaultTipo: 'BUFALA', esDual: false };
  }
  return { permiteVaca: true, permiteBufala: false, defaultTipo: 'VACA', esDual: false };
}

export interface EstadoTipoLecheEnTicket {
  permiteVaca: boolean;
  permiteBufala: boolean;
  defaultTipo: 'VACA' | 'BUFALA';
  esDual: boolean;
  yaTieneVaca: boolean;
  yaTieneBufala: boolean;
  ambosRegistrados: boolean;
  motivoBloqueoVaca?: string;
  motivoBloqueoBufala?: string;
  etiquetaEstado: string;
}

/**
 * Calcula las opciones válidas de tipo de leche (VACA / BUFALA) para una finca dentro de un ticket:
 * - Solo Vaca: bloquea Búfala y fija VACA.
 * - Solo Búfala: bloquea Vaca y fija BUFALA.
 * - Dual (Ambas): permite elegir libremente en la 1.ª carga; si ya registró VACA en ese ticket,
 *   bloquea VACA y fuerza BUFALA (y viceversa). Si ya registró ambos, bloquea ambos.
 */
export function getEstadoTipoLecheEnTicket(
  finca: any,
  tiposYaRegistradosEnTicket: Iterable<string> = [],
  opts?: { tieneModuloBufala?: boolean; tipoActualEdicion?: 'VACA' | 'BUFALA' | null }
): EstadoTipoLecheEnTicket {
  const tieneModuloBufala = opts?.tieneModuloBufala !== false;
  const tipoActualEdicion = opts?.tipoActualEdicion || null;

  const setRegistrados = new Set<'VACA' | 'BUFALA'>();
  for (const raw of tiposYaRegistradosEnTicket) {
    const norm = String(raw || 'VACA').toUpperCase().includes('BUFAL') ? 'BUFALA' : 'VACA';
    setRegistrados.add(norm);
  }

  const yaTieneVaca = setRegistrados.has('VACA') && tipoActualEdicion !== 'VACA';
  const yaTieneBufala = setRegistrados.has('BUFALA') && tipoActualEdicion !== 'BUFALA';

  if (!tieneModuloBufala) {
    return {
      permiteVaca: !yaTieneVaca,
      permiteBufala: false,
      defaultTipo: 'VACA',
      esDual: false,
      yaTieneVaca,
      yaTieneBufala: false,
      ambosRegistrados: yaTieneVaca,
      motivoBloqueoVaca: yaTieneVaca ? 'Esta finca ya fue registrada en este ticket' : undefined,
      motivoBloqueoBufala: 'Módulo de Búfala no habilitado',
      etiquetaEstado: yaTieneVaca ? 'Ya registrada en este ticket' : 'Fijo: Solo Vaca',
    };
  }

  if (!finca) {
    return {
      permiteVaca: true,
      permiteBufala: true,
      defaultTipo: 'VACA',
      esDual: true,
      yaTieneVaca: false,
      yaTieneBufala: false,
      ambosRegistrados: false,
      etiquetaEstado: 'Selecciona una finca',
    };
  }

  const base = getPermisosTipoLecheFinca(finca);

  if (!base.esDual) {
    if (base.permiteBufala && !base.permiteVaca) {
      return {
        permiteVaca: false,
        permiteBufala: !yaTieneBufala,
        defaultTipo: 'BUFALA',
        esDual: false,
        yaTieneVaca: false,
        yaTieneBufala,
        ambosRegistrados: yaTieneBufala,
        motivoBloqueoVaca: 'Esta finca solo produce leche de Búfala',
        motivoBloqueoBufala: yaTieneBufala ? 'Búfala ya registrada en este ticket' : undefined,
        etiquetaEstado: yaTieneBufala ? 'Búfala ya registrada en este ticket' : 'Fijo: Solo Búfala',
      };
    }
    return {
      permiteVaca: !yaTieneVaca,
      permiteBufala: false,
      defaultTipo: 'VACA',
      esDual: false,
      yaTieneVaca,
      yaTieneBufala: false,
      ambosRegistrados: yaTieneVaca,
      motivoBloqueoVaca: yaTieneVaca ? 'Vaca ya registrada en este ticket' : undefined,
      motivoBloqueoBufala: 'Esta finca solo produce leche de Vaca',
      etiquetaEstado: yaTieneVaca ? 'Vaca ya registrada en este ticket' : 'Fijo: Solo Vaca',
    };
  }

  // Finca Dual (Vaca y Búfala)
  const permiteVaca = !yaTieneVaca;
  const permiteBufala = !yaTieneBufala;
  const ambosRegistrados = yaTieneVaca && yaTieneBufala;

  let defaultTipo: 'VACA' | 'BUFALA' = tipoActualEdicion || 'VACA';
  if (defaultTipo === 'VACA' && !permiteVaca && permiteBufala) defaultTipo = 'BUFALA';
  if (defaultTipo === 'BUFALA' && !permiteBufala && permiteVaca) defaultTipo = 'VACA';

  let etiquetaEstado = 'Finca Dual (Vaca o Búfala)';
  if (ambosRegistrados) {
    etiquetaEstado = 'Vaca y Búfala ya registradas en este ticket';
  } else if (yaTieneVaca) {
    etiquetaEstado = 'Vaca ya registrada ➔ Solo Búfala';
  } else if (yaTieneBufala) {
    etiquetaEstado = 'Búfala ya registrada ➔ Solo Vaca';
  }

  return {
    permiteVaca,
    permiteBufala,
    defaultTipo,
    esDual: true,
    yaTieneVaca,
    yaTieneBufala,
    ambosRegistrados,
    motivoBloqueoVaca: yaTieneVaca ? 'Ya se registró Vaca para esta finca en este ticket' : undefined,
    motivoBloqueoBufala: yaTieneBufala ? 'Ya se registró Búfala para esta finca en este ticket' : undefined,
    etiquetaEstado,
  };
}

/**
 * Determina estrictamente si un viaje de ruta ha concluido su fase de recolección en campo
 * y ha sido efectivamente despachado / enviado a Receptoría de Planta o Compañía.
 * 
 * REGLA MAESTRA DE NEGOCIO:
 * Los procesos operativos se respetan obligatoriamente (incluso para ADMIN y SUPER ADMIN).
 * Si un chofer aún no ha terminado la ruta ni ha enviado el viaje a receptoría o compañía,
 * la vista de Receptoría NO debe permitir verificar litros ni descargar en silos.
 */
export const viajeEstaEnviadoAReceptoria = (viaje: Partial<ControlRutaDto> | any): boolean => {
  if (!viaje) return false;

  const procesoId = Number(viaje.procesoActualId || viaje.ProcesoActualId || 1);
  const estado = String(viaje.estado || viaje.Estado || '').toUpperCase().trim();
  const codigoProceso = String(viaje.codigoProceso || viaje.CodigoProceso || '').toUpperCase().trim();
  const fechaLlegada = viaje.fechaLlegadaReceptoria || viaje.FechaLlegadaReceptoria;
  const litrosRecep = Number(viaje.totalLitrosReceptoria || viaje.TotalLitrosReceptoria || 0);

  // 1. ProcesoActualId >= 2 significa que concluyó recolección y pasó a Receptoría (2), Descarga/Despacho (3) o Finalizado (4)
  if (procesoId >= 2) return true;

  // 2. Si tiene fecha de llegada a receptoría registrada o ya se le asignaron litros para receptoría
  if (fechaLlegada != null || litrosRecep > 0) return true;

  // 3. Códigos de proceso o estados que indican que ya arribó a receptoría o está despachado / finalizado
  const estadosEnviado = [
    'RECIBIDO', 'EN RECEPTORIA', 'EN_RECEPTORIA', 'RECEPCIONADO', 
    'EN ESPERA', 'EN_ESPERA_RECEPTORIA', 'POR VERIFICACIÓN', 'POR VERIFICACION', 
    'EN SILOS', 'EN SILO', 'CAMINO_COMPANIA', 'CAMINO A COMPAÑIA', 'EN VIA', 
    'ENTREGADO', 'FINALIZADO', 'CERRADO'
  ];
  if (estadosEnviado.includes(codigoProceso) || estadosEnviado.includes(estado)) {
    return true;
  }

  return false;
};

/**
 * Determina si un ticket es visible en Receptoría (Entrada / Reportes / Web).
 * Excluye estrictamente tickets abiertos en ruta ("ABIERTO", "ABIERTO-EN RUTA", "EN RUTA", etc.)
 * que solo deben verse en la vista de Chofer / Recolección en Ruta hasta que sean enviados a Receptoría.
 */
export const esTicketVisibleEnReceptoria = (x: Partial<ControlRutaDto> | any): boolean => {
  if (!x || !x.id) return false;
  return viajeEstaEnviadoAReceptoria(x);
};


