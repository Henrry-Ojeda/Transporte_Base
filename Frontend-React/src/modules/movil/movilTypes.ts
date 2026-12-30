export interface DispositivoMovilData {
  token: string;
  empresaCodigo: string;
  empresaNombre: string;
  empresaLogo?: string;
  id: number;
  username: string;
  nombreCompleto: string;
  rol: string;
  permisoCrearViaje?: boolean;
  camionId?: number;
  placaCamion?: string;
  capacidadTanqueLitros: number;
  permisos: string[];
  modulosHabilitados: string[];
}

export interface CargaOffline {
  localId: string;
  dbLocalId?: number;
  fecha: string;
  hora: string;
  fincaId: number;
  fincaNombre: string;
  litros: number;
  tipoLeche: string;
  esAcida: boolean;
  esDiferido: boolean;
  litrosDiferir?: number;
  temperatura?: number;
  observacion?: string;
  fotoRecibo?: string;
  synced: boolean;
  syncedAt?: string;
  serverTicketId?: number;
}
