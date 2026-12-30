import { getHoyLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { mantenimientoApi } from '@/api/mantenimiento.api';
import { catalogosApi } from '@/api/catalogos.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect, type SelectOption } from '@/components/common/SearchableSelect';
import { confirmDeleteOrDeactivate } from '@/lib/sweetalert';
import { ExpedienteCamionModal } from '@/components/common/ExpedienteCamionModal';
import { ImagenLightboxModal } from '@/modules/operaciones/components/ImagenLightboxModal';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import Swal from 'sweetalert2';
import type {
  MantenimientoCamionDto,
  CrearMantenimientoCamionDto,
  AlertaPreventivaDto,
  EvaluacionCamionFlotaDto,
  CamionDto,
} from '@/types';

const limpiarMarcaModelo = (c: any): string => {
  const raw = String(c?.marcaModelo || `${c?.marca || ''} ${c?.modelo || ''}`).trim();
  if (!raw) return 'Cisterna';
  return raw.replace(/^(\S+)\s+\1\b/i, '$1');
};

export const MantenimientoPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { canCreate, canEdit, canDelete } = useModulePermissions('HISTORIAL_CAMIONES');

  const [activeTab, setActiveTab] = useState<'evaluacion_flota' | 'tareas_mecanico' | 'tareas_completadas' | 'mantenimientos' | 'alertas'>('evaluacion_flota');
  const [filtroRecomendacion, setFiltroRecomendacion] = useState<'TODOS' | 'EVALUAR_VENTA' | 'MONITOREAR' | 'CONSERVAR'>('TODOS');
  const [modalNuevaTarea, setModalNuevaTarea] = useState(false);
  const [formNuevaTarea, setFormNuevaTarea] = useState({
    camionId: '',
    urgencia: 'ALTA',
    titulo: '',
    descripcion: '',
    odometroKm: '',
    fotoUrl: '',
  });
  const [expedienteCamionId, setExpedienteCamionId] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);
  const [filtroCamion, setFiltroCamion] = useState<string>('');
  const [filtroTipo, setFiltroTipo] = useState<string>('');
  const [filtroEstado, setFiltroEstado] = useState<string>('');

  const [modalAbierto, setModalAbierto] = useState<boolean>(false);
  const [modoEdicionId, setModoEdicionId] = useState<number | null>(null);

  const initialForm: CrearMantenimientoCamionDto = {
    camionId: 0,
    tipoEvento: 'PREVENTIVO',
    titulo: '',
    descripcion: '',
    fechaEvento: getHoyLocalYMD(),
    odometroKm: undefined,
    proximoKmSugerido: undefined,
    proximaFechaSugerida: undefined,
    tallerOMecanico: '',
    estado: 'RESUELTO',
    costoTotalUSD: 0,
  };
  const [form, setForm] = useState<CrearMantenimientoCamionDto>(initialForm);

  // Queries
  const { data: mantenimientos = [], isLoading: loadingMants, refetch: refetchMants } = useQuery<MantenimientoCamionDto[]>({
    queryKey: ['mantenimientos', filtroCamion, filtroTipo, filtroEstado],
    queryFn: () =>
      mantenimientoApi.getMantenimientos(
        filtroCamion ? Number(filtroCamion) : undefined,
        filtroTipo || undefined,
        filtroEstado || undefined
      ),
  });

  const { data: incidentes = [], isLoading: loadingIncidentes, refetch: refetchIncidentes } = useQuery<MantenimientoCamionDto[]>({
    queryKey: ['mantenimientos-incidentes'],
    queryFn: () => mantenimientoApi.getIncidentes(),
  });

  const { data: alertas = [], isLoading: loadingAlertas, refetch: refetchAlertas } = useQuery<AlertaPreventivaDto[]>({
    queryKey: ['mantenimientos-alertas'],
    queryFn: () => mantenimientoApi.getAlertas(),
  });

  const { data: evaluacionFlota = [], isLoading: loadingEvaluacion, refetch: refetchEvaluacion } = useQuery<EvaluacionCamionFlotaDto[]>({
    queryKey: ['mantenimientos-evaluacion-flota'],
    queryFn: () => mantenimientoApi.getEvaluacionFlota(),
  });

  const { data: camiones = [] } = useQuery<CamionDto[]>({
    queryKey: ['camiones-mantenimiento'],
    queryFn: () => catalogosApi.getCamiones(false),
  });

  const camionOptions: SelectOption[] = useMemo(
    () =>
      camiones.map((c) => ({
        value: c.id,
        label: `${c.placa} · ${limpiarMarcaModelo(c)}`.trim(),
        subLabel: `Chofer: ${c.choferNombre || 'Sin chofer'} | Estado: ${c.estado || (c.activo ? 'ACTIVO' : 'INACTIVO')}`,
        badge: (c.estado || '').toUpperCase() === 'MANTENIMIENTO' ? 'TALLER' : undefined,
      })),
    [camiones]
  );

  const tipoEventoOptions: SelectOption[] = [
    { value: 'CAMBIO_ACEITE', label: 'Cambio de Aceite / Filtros' },
    { value: 'CAUCHOS', label: 'Cambio / Rotación de Cauchos' },
    { value: 'PREVENTIVO', label: 'Mantenimiento Preventivo General' },
    { value: 'CORRECTIVO', label: 'Reparación Correctiva' },
    { value: 'SINIESTRO_CHOFER', label: 'Siniestro / Incidente Chofer' },
    { value: 'INCIDENTE', label: 'Incidente Reportado' },
  ];

  const estadoOptions: SelectOption[] = [
    { value: 'RESUELTO', label: 'Resuelto / Listo para rodar' },
    { value: 'EN_TALLER', label: 'En Taller / En proceso de reparación' },
    { value: 'PENDIENTE', label: 'Pendiente / Reportado' },
    { value: 'REPORTADO_CHOFER', label: 'Reportado por Chofer' },
  ];

  // Mutación: Crear Nueva Tarea / Notificar al Mecánico (Admin -> Taller)
  const mutationReportarTarea = useMutation({
    mutationFn: (dto: { camionId: number; titulo: string; descripcion: string; urgencia: string; odometroKm?: number; fotoUrl?: string }) =>
      mantenimientoApi.reportarIncidente(dto),
    onSuccess: (data) => {
      toast.success(data?.message || 'Tarea enviada al mecánico / taller exitosamente');
      setModalNuevaTarea(false);
      setFormNuevaTarea({ camionId: '', urgencia: 'ALTA', titulo: '', descripcion: '', odometroKm: '', fotoUrl: '' });
      queryClient.invalidateQueries({ queryKey: ['mantenimientos-incidentes'] });
      queryClient.invalidateQueries({ queryKey: ['mantenimientos'] });
      queryClient.invalidateQueries({ queryKey: ['mantenimientos-evaluacion-flota'] });
      queryClient.invalidateQueries({ queryKey: ['camiones-mantenimiento'] });
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || 'Error al notificar la tarea al mecánico');
    },
  });

  // Mutación: Cambiar Estado de Incidente (Taller <-> Chofer)
  const mutationCambiarEstadoIncidente = useMutation({
    mutationFn: ({ id, dto }: { id: number; dto: { estado: string; tallerOMecanico?: string; costoTotalUSD?: number; solucionAplicada?: string; fotoSolucionUrl?: string } }) =>
      mantenimientoApi.actualizarEstadoIncidente(id, dto),
    onSuccess: (data: any) => {
      toast.success(data?.message || 'Estado del incidente actualizado correctamente');
      queryClient.invalidateQueries({ queryKey: ['mantenimientos-incidentes'] });
      queryClient.invalidateQueries({ queryKey: ['mantenimientos'] });
      queryClient.invalidateQueries({ queryKey: ['mantenimientos-evaluacion-flota'] });
      queryClient.invalidateQueries({ queryKey: ['camiones'] });
      queryClient.invalidateQueries({ queryKey: ['camiones-catalogos'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al actualizar el estado del incidente');
    },
  });

  // Mutaciones
  const mutationGuardar = useMutation({
    mutationFn: (dto: CrearMantenimientoCamionDto) =>
      modoEdicionId ? mantenimientoApi.actualizar(modoEdicionId, dto) : mantenimientoApi.crear(dto),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Mantenimiento registrado exitosamente');
      queryClient.invalidateQueries({ queryKey: ['mantenimientos'] });
      queryClient.invalidateQueries({ queryKey: ['mantenimientos-alertas'] });
      queryClient.invalidateQueries({ queryKey: ['mantenimientos-evaluacion-flota'] });
      queryClient.invalidateQueries({ queryKey: ['mantenimientos-incidentes'] });
      queryClient.invalidateQueries({ queryKey: ['camiones'] });
      queryClient.invalidateQueries({ queryKey: ['camiones-catalogos'] });
      queryClient.invalidateQueries({ queryKey: ['camiones-mantenimiento'] });
      cerrarModal();
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al guardar mantenimiento');
    },
  });

  const mutationEliminar = useMutation({
    mutationFn: (id: number) => mantenimientoApi.eliminar(id),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Registro de mantenimiento eliminado');
      queryClient.invalidateQueries({ queryKey: ['mantenimientos'] });
      queryClient.invalidateQueries({ queryKey: ['mantenimientos-alertas'] });
      queryClient.invalidateQueries({ queryKey: ['mantenimientos-evaluacion-flota'] });
      queryClient.invalidateQueries({ queryKey: ['mantenimientos-incidentes'] });
      queryClient.invalidateQueries({ queryKey: ['camiones'] });
      queryClient.invalidateQueries({ queryKey: ['camiones-catalogos'] });
      queryClient.invalidateQueries({ queryKey: ['camiones-mantenimiento'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al eliminar mantenimiento');
    },
  });

  const abrirModalCrear = () => {
    setModoEdicionId(null);
    setForm(initialForm);
    setModalAbierto(true);
  };

  const abrirModalEditar = (item: MantenimientoCamionDto) => {
    setModoEdicionId(item.id);
    setForm({
      camionId: item.camionId,
      tipoEvento: item.tipoEvento,
      titulo: item.titulo,
      descripcion: item.descripcion || '',
      fechaEvento: item.fechaEvento ? item.fechaEvento.split('T')[0] : getHoyLocalYMD(),
      odometroKm: item.odometroKm,
      proximoKmSugerido: item.proximoKmSugerido,
      proximaFechaSugerida: item.proximaFechaSugerida ? item.proximaFechaSugerida.split('T')[0] : undefined,
      tallerOMecanico: item.tallerOMecanico || '',
      estado: item.estado,
      costoTotalUSD: item.costoTotalUSD || 0,
    });
    setModalAbierto(true);
  };

  const cerrarModal = () => {
    setModalAbierto(false);
    setModoEdicionId(null);
  };

  // Métricas
  const totalEnTaller = mantenimientos.filter((m) => m.estado === 'EN_TALLER').length;
  const totalReportados = mantenimientos.filter((m) => m.estado === 'REPORTADO_CHOFER' || m.estado === 'PENDIENTE').length;
  const totalAlertasCriticas = alertas.filter(
    (a) => a.proximoKmSugerido != null && a.odometroActualKm >= a.proximoKmSugerido
  ).length;
  const costoTotalUSD = mantenimientos.reduce((acc, m) => acc + (m.costoTotalUSD || 0), 0);
  const camionesOperativosCount = useMemo(
    () =>
      camiones.filter((c) => {
        const est = (c.estado || '').toUpperCase();
        return c.activo && est !== 'MANTENIMIENTO' && est !== 'INACTIVO';
      }).length,
    [camiones]
  );
  const totalEvaluarVenta = useMemo(
    () => evaluacionFlota.filter((e) => e.recomendacion === 'EVALUAR_VENTA').length,
    [evaluacionFlota]
  );
  const evaluacionFiltrada = useMemo(
    () =>
      filtroRecomendacion === 'TODOS'
        ? evaluacionFlota
        : evaluacionFlota.filter((e) => e.recomendacion === filtroRecomendacion),
    [evaluacionFlota, filtroRecomendacion]
  );

  const columns: ColumnDef<MantenimientoCamionDto>[] = [
    {
      header: 'FECHA',
      accessorKey: 'fechaEvento',
      sortable: true,
      width: '105px',
      cell: (row) => (
        <strong style={{ color: '#0f172a', fontSize: '13px', fontWeight: 700 }}>
          {row.fechaEvento ? row.fechaEvento.split('T')[0] : '-'}
        </strong>
      ),
    },
    {
      header: 'CAMIÓN',
      accessorKey: 'camionPlaca',
      sortable: true,
      width: '150px',
      cell: (row) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <i className="fa-solid fa-truck" style={{ color: '#2563eb' }}></i>
          <div>
            <button
              type="button"
              onClick={() => setExpedienteCamionId(row.camionId)}
              style={{ fontWeight: 800, color: '#1d4ed8', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
              title="Abrir Expediente Integral del Camión"
            >
              {row.camionPlaca || `ID #${row.camionId}`}
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
              <span style={{ fontSize: '11px', color: '#64748b' }}>{row.choferNombre || 'Chofer'}</span>
              {row.fotoUrl && (
                <button
                  type="button"
                  onClick={() => setLightbox({ src: row.fotoUrl!, title: `Avería: ${row.titulo}` })}
                  className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 cursor-pointer"
                  title="Ver foto avería"
                >
                  <i className="fa-solid fa-camera"></i>
                </button>
              )}
              {row.fotoSolucionUrl && (
                <button
                  type="button"
                  onClick={() => setLightbox({ src: row.fotoSolucionUrl!, title: `Reparación: ${row.titulo}` })}
                  className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-pointer"
                  title="Ver foto reparación"
                >
                  <i className="fa-solid fa-screwdriver-wrench"></i>
                </button>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      header: 'TIPO SERVICIO',
      accessorKey: 'tipoEvento',
      sortable: true,
      width: '150px',
      cell: (row) => {
        const tipos: Record<string, { label: string; bg: string; color: string; border: string; icon: string }> = {
          CAMBIO_ACEITE: { label: 'Cambio de Aceite', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe', icon: 'fa-oil-can' },
          CAUCHOS: { label: 'Cauchos / Neumáticos', bg: '#fdf4ff', color: '#a21caf', border: '#f0abfc', icon: 'fa-circle-dot' },
          PREVENTIVO: { label: 'Preventivo', bg: '#ecfdf5', color: '#047857', border: '#a7f3d0', icon: 'fa-wrench' },
          CORRECTIVO: { label: 'Correctivo', bg: '#fffbeb', color: '#b45309', border: '#fde68a', icon: 'fa-triangle-exclamation' },
          SINIESTRO_CHOFER: { label: 'Siniestro / Incidente', bg: '#fef2f2', color: '#dc2626', border: '#fecaca', icon: 'fa-car-burst' },
        };
        const t = tipos[row.tipoEvento] || { label: row.tipoEvento, bg: '#f8fafc', color: '#475569', border: '#cbd5e1', icon: 'fa-wrench' };
        return (
          <span
            className="badge"
            style={{
              background: t.bg,
              color: t.color,
              border: `1px solid ${t.border}`,
              fontWeight: 800,
              fontSize: '11px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <i className={`fa-solid ${t.icon}`}></i> {t.label}
          </span>
        );
      },
    },
    {
      header: 'DESCRIPCIÓN DEL EVENTO',
      accessorKey: 'titulo',
      cell: (row) => (
        <div>
          <div style={{ fontWeight: 700, color: '#0f172a' }}>{row.titulo}</div>
          {row.descripcion && (
            <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px', lineHeight: 1.3 }}>
              {row.descripcion}
            </div>
          )}
        </div>
      ),
    },
    {
      header: 'KM / PRÓXIMO',
      accessorKey: 'odometroKm',
      width: '130px',
      cell: (row) => (
        <div>
          <div style={{ fontWeight: 800, color: '#0f172a', fontFamily: 'monospace' }}>
            {row.odometroKm != null ? `${row.odometroKm.toLocaleString()} Km` : '-'}
          </div>
          {row.proximoKmSugerido && (
            <div style={{ fontSize: '11px', color: '#b45309', fontWeight: 600 }}>
              Próx: {row.proximoKmSugerido.toLocaleString()} Km
            </div>
          )}
        </div>
      ),
    },
    {
      header: 'TALLER / MECÁNICO',
      accessorKey: 'tallerOMecanico',
      cell: (row) => (
        <span style={{ fontSize: '12.5px', color: '#334155', fontWeight: 600 }}>
          {row.tallerOMecanico || 'Taller Interno Base'}
        </span>
      ),
    },
    {
      header: 'COSTO (USD)',
      accessorKey: 'costoTotalUSD',
      sortable: true,
      width: '115px',
      cell: (row) => (
        <span style={{ fontWeight: 900, color: '#059669', fontFamily: 'monospace', fontSize: '13.5px' }}>
          ${Number(row.costoTotalUSD || 0).toFixed(2)}
        </span>
      ),
    },
    {
      header: 'ESTADO',
      accessorKey: 'estado',
      sortable: true,
      width: '120px',
      cell: (row) => {
        const esResuelto = row.estado === 'RESUELTO';
        const esTaller = row.estado === 'EN_TALLER';
        return (
          <span
            className="badge"
            style={{
              background: esResuelto ? '#ecfdf5' : esTaller ? '#fef3c7' : '#fef2f2',
              color: esResuelto ? '#059669' : esTaller ? '#d97706' : '#dc2626',
              border: `1px solid ${esResuelto ? '#a7f3d0' : esTaller ? '#fde68a' : '#fecaca'}`,
              fontWeight: 800,
              fontSize: '11px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <i className={`fa-solid ${esResuelto ? 'fa-check' : esTaller ? 'fa-screwdriver-wrench' : 'fa-clock'}`}></i>
            {esResuelto ? 'Resuelto' : esTaller ? 'En Taller' : 'Pendiente'}
          </span>
        );
      },
    },
    {
      header: 'ACCIONES',
      width: '90px',
      cell: (row) => (
        <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
          {canEdit && (
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => abrirModalEditar(row)}
              title="Editar servicio"
              style={{ height: '30px', width: '30px', padding: 0, borderRadius: '6px' }}
            >
              <i className="fa-solid fa-pen-to-square" style={{ fontSize: '11px' }}></i>
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={async () => {
                if (await confirmDeleteOrDeactivate('Eliminar registro de mantenimiento', `#${row.id}`)) {
                  mutationEliminar.mutate(row.id);
                }
              }}
              title="Eliminar"
              style={{ height: '30px', width: '30px', padding: 0, borderRadius: '6px', color: '#ef4444', borderColor: '#fca5a5' }}
            >
              <i className="fa-solid fa-trash-can" style={{ fontSize: '11px' }}></i>
            </button>
          )}
        </div>
      ),
    },
  ];

  const columnsIncidentes: ColumnDef<MantenimientoCamionDto>[] = [
    {
      header: 'FECHA REPORTE',
      accessorKey: 'fechaEvento',
      sortable: true,
      width: '115px',
      cell: (row) => (
        <strong style={{ color: '#0f172a', fontSize: '12.5px', fontWeight: 700 }}>
          {row.fechaEvento ? row.fechaEvento.split('T')[0] : '-'}
        </strong>
      ),
    },
    {
      header: 'CAMIÓN & CHOFER',
      accessorKey: 'camionPlaca',
      sortable: true,
      width: '175px',
      cell: (row) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <i className="fa-solid fa-truck" style={{ color: '#2563eb' }}></i>
          <div>
            <button
              type="button"
              onClick={() => setExpedienteCamionId(row.camionId)}
              style={{ fontWeight: 800, color: '#1d4ed8', fontFamily: 'monospace', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
              title="Ver Expediente Integral del Camión"
            >
              {row.camionPlaca || `Camión #${row.camionId}`}
            </button>
            <span style={{ fontSize: '11px', color: '#64748b', display: 'block' }}>
              {row.choferNombre || 'Chofer asignado'}
            </span>
            {(row.fotoUrl || row.fotoSolucionUrl) && (
              <div className="flex gap-1 mt-1">
                {row.fotoUrl && (
                  <button
                    type="button"
                    onClick={() => setLightbox({ src: row.fotoUrl!, title: `Foto Avería — ${row.titulo}` })}
                    className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 cursor-pointer"
                  >
                    <i className="fa-solid fa-camera mr-1"></i>Avería
                  </button>
                )}
                {row.fotoSolucionUrl && (
                  <button
                    type="button"
                    onClick={() => setLightbox({ src: row.fotoSolucionUrl!, title: `Foto Reparación — ${row.titulo}` })}
                    className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 cursor-pointer"
                  >
                    <i className="fa-solid fa-check mr-1"></i>Reparación
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      ),
    },
    {
      header: 'URGENCIA',
      accessorKey: 'urgencia',
      sortable: true,
      width: '110px',
      cell: (row) => {
        const urg = (row.urgencia || 'MEDIA').toUpperCase();
        if (urg === 'ALTA' || urg === 'CRITICA') {
          return (
            <span
              className="badge"
              style={{
                background: '#fef2f2',
                color: '#dc2626',
                border: '1.5px solid #fecaca',
                fontWeight: 800,
                fontSize: '11px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <i className="fa-solid fa-fire text-red-500"></i> ALTA
            </span>
          );
        }
        if (urg === 'BAJA') {
          return (
            <span
              className="badge"
              style={{
                background: '#f8fafc',
                color: '#64748b',
                border: '1px solid #cbd5e1',
                fontWeight: 700,
                fontSize: '11px',
              }}
            >
              BAJA
            </span>
          );
        }
        return (
          <span
            className="badge"
            style={{
              background: '#fffbeb',
              color: '#d97706',
              border: '1px solid #fde68a',
              fontWeight: 800,
              fontSize: '11px',
            }}
          >
            MEDIA
          </span>
        );
      },
    },
    {
      header: 'AVERÍA / TAREA REPORTADA',
      accessorKey: 'titulo',
      cell: (row) => (
        <div>
          <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '13px' }}>{row.titulo}</div>
          {row.descripcion && (
            <div style={{ fontSize: '12px', color: '#475569', marginTop: '3px', lineHeight: 1.35 }}>
              {row.descripcion}
            </div>
          )}
          {row.solucionAplicada && (
            <div style={{ fontSize: '11.5px', color: '#059669', marginTop: '4px', fontWeight: 600 }}>
              <i className="fa-solid fa-wrench" style={{ marginRight: '4px' }}></i>
              Solución: {row.solucionAplicada}
            </div>
          )}
        </div>
      ),
    },
    {
      header: 'ESTADO TALLER',
      accessorKey: 'estado',
      sortable: true,
      width: '140px',
      cell: (row) => {
        const est = (row.estado || '').toUpperCase();
        if (est === 'EN_TALLER') {
          return (
            <span
              className="badge"
              style={{
                background: '#fffbeb',
                color: '#b45309',
                border: '1.5px solid #fde68a',
                fontWeight: 800,
                fontSize: '11px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <i className="fa-solid fa-wrench"></i> EN TALLER
            </span>
          );
        }
        if (est === 'RESUELTO') {
          return (
            <span
              className="badge"
              style={{
                background: '#ecfdf5',
                color: '#059669',
                border: '1.5px solid #a7f3d0',
                fontWeight: 800,
                fontSize: '11px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <i className="fa-solid fa-circle-check"></i> RESUELTO
            </span>
          );
        }
        return (
          <span
            className="badge"
            style={{
              background: '#fef2f2',
              color: '#b91c1c',
              border: '1.5px solid #fecaca',
              fontWeight: 800,
              fontSize: '11px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <i className="fa-solid fa-bell"></i> REPORTADO
          </span>
        );
      },
    },
    {
      header: 'ACCIONES MECÁNICO',
      width: '180px',
      cell: (row) => {
        const est = (row.estado || '').toUpperCase();
        return (
          <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            {canEdit && est !== 'EN_TALLER' && est !== 'RESUELTO' && (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  Swal.fire({
                    title: '¿Ingresar camión a Taller?',
                    text: `El camión ${row.camionPlaca} pasará a estado MANTENIMIENTO y no estará disponible para planificaciones de ruta.`,
                    icon: 'warning',
                    showCancelButton: true,
                    confirmButtonText: 'Sí, ingresar a Taller',
                    cancelButtonText: 'Cancelar',
                    confirmButtonColor: '#d97706',
                  }).then((res) => {
                    if (res.isConfirmed) {
                      mutationCambiarEstadoIncidente.mutate({
                        id: row.id,
                        dto: { estado: 'EN_TALLER', tallerOMecanico: 'Taller Central' },
                      });
                    }
                  });
                }}
                style={{
                  height: '30px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  color: '#b45309',
                  borderColor: '#fde68a',
                  background: '#fffbeb',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
                title="Pasa el camión a mantenimiento y lo inhabilita en rutas"
              >
                <i className="fa-solid fa-wrench"></i> A Taller
              </button>
            )}

            {canEdit && est !== 'RESUELTO' && (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  Swal.fire({
                    title: 'Completar Reparación',
                    html: `
                      <div style="text-align: left; font-size: 13px;">
                        <label style="font-weight: 700; display: block; margin-bottom: 4px;">Solución / Tareas Realizadas:</label>
                        <textarea id="swal-solucion" class="swal2-textarea" placeholder="Ej: Cambio de aceite y filtro 15W40, ajuste de frenos..." style="width: 100%; margin: 0 0 10px 0; height: 70px;"></textarea>
                        <label style="font-weight: 700; display: block; margin-bottom: 4px;">Costo Total Invertido (USD):</label>
                        <input id="swal-costo" type="number" step="0.01" class="swal2-input" placeholder="0.00" style="width: 100%; margin: 0 0 10px 0;" />
                        <label style="font-weight: 700; display: block; margin-bottom: 4px;">Foto de Reparación / Evidencia (Opcional):</label>
                        <input id="swal-foto-sol" type="file" accept="image/*" style="width: 100%; font-size: 12px;" />
                      </div>
                    `,
                    focusConfirm: false,
                    showCancelButton: true,
                    confirmButtonText: '✅ Reparado (Habilitar Camión)',
                    cancelButtonText: 'Cancelar',
                    confirmButtonColor: '#059669',
                    preConfirm: async () => {
                      const sol = (document.getElementById('swal-solucion') as HTMLTextAreaElement)?.value || '';
                      const costo = parseFloat((document.getElementById('swal-costo') as HTMLInputElement)?.value || '0');
                      const fileInput = document.getElementById('swal-foto-sol') as HTMLInputElement | null;
                      let fotoSolucionUrl: string | undefined;
                      const file = fileInput?.files?.[0];
                      if (file) {
                        fotoSolucionUrl = await new Promise<string>((resolve) => {
                          const r = new FileReader();
                          r.onload = () => resolve(String(r.result || ''));
                          r.onerror = () => resolve('');
                          r.readAsDataURL(file);
                        });
                      }
                      return { solucionAplicada: sol, costoTotalUSD: isNaN(costo) ? 0 : costo, fotoSolucionUrl };
                    },
                  }).then((res) => {
                    if (res.isConfirmed && res.value) {
                      mutationCambiarEstadoIncidente.mutate({
                        id: row.id,
                        dto: {
                          estado: 'RESUELTO',
                          solucionAplicada: res.value.solucionAplicada,
                          costoTotalUSD: res.value.costoTotalUSD,
                          fotoSolucionUrl: res.value.fotoSolucionUrl || undefined,
                        },
                      });
                    }
                  });
                }}
                style={{
                  height: '30px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  color: '#059669',
                  borderColor: '#a7f3d0',
                  background: '#ecfdf5',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
                title="Marca como resuelto y devuelve el camión a estado ACTIVO"
              >
                <i className="fa-solid fa-check"></i> Listo
              </button>
            )}
          </div>
        );
      },
    },
  ];

  const urgenciaPeso = (u?: string) => {
    const up = (u || 'MEDIA').toUpperCase();
    if (up === 'CRITICA') return 4;
    if (up === 'ALTA') return 3;
    if (up === 'MEDIA') return 2;
    return 1;
  };

  const tareasPendientesMecanico = useMemo(
    () =>
      [...incidentes]
        .filter((i) => {
          const est = (i.estado || '').toUpperCase();
          return est !== 'RESUELTO' && est !== 'COMPLETADO';
        })
        .sort((a, b) => urgenciaPeso(b.urgencia) - urgenciaPeso(a.urgencia)),
    [incidentes]
  );

  const tareasCompletadasMecanico = useMemo(
    () =>
      incidentes.filter((i) => {
        const est = (i.estado || '').toUpperCase();
        return est === 'RESUELTO' || est === 'COMPLETADO';
      }),
    [incidentes]
  );

  const columnsCompletadas: ColumnDef<MantenimientoCamionDto>[] = [
    {
      header: 'FECHA',
      accessorKey: 'fechaEvento',
      sortable: true,
      width: '110px',
      cell: (row) => (
        <strong style={{ color: '#0f172a', fontSize: '12.5px' }}>
          {row.fechaEvento ? row.fechaEvento.split('T')[0] : '-'}
        </strong>
      ),
    },
    {
      header: 'CAMIÓN',
      accessorKey: 'camionPlaca',
      sortable: true,
      width: '175px',
      cell: (row) => (
        <div>
          <button
            type="button"
            onClick={() => setExpedienteCamionId(row.camionId)}
            style={{ fontWeight: 800, color: '#1d4ed8', fontFamily: 'monospace', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
            title="Ver Expediente Integral del Camión"
          >
            {row.camionPlaca || `Camión #${row.camionId}`}
          </button>
          <span style={{ fontSize: '11px', color: '#64748b', display: 'block' }}>{row.choferNombre || 'Flota'}</span>
          {(row.fotoUrl || row.fotoSolucionUrl) && (
            <div className="flex gap-1 mt-1">
              {row.fotoUrl && (
                <button
                  type="button"
                  onClick={() => setLightbox({ src: row.fotoUrl!, title: `Foto Avería — ${row.titulo}` })}
                  className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 cursor-pointer"
                >
                  <i className="fa-solid fa-camera mr-1"></i>Avería
                </button>
              )}
              {row.fotoSolucionUrl && (
                <button
                  type="button"
                  onClick={() => setLightbox({ src: row.fotoSolucionUrl!, title: `Foto Reparación — ${row.titulo}` })}
                  className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 cursor-pointer"
                >
                  <i className="fa-solid fa-check mr-1"></i>Reparación
                </button>
              )}
            </div>
          )}
        </div>
      ),
    },
    {
      header: 'TAREA & SOLUCIÓN APLICADA',
      accessorKey: 'titulo',
      cell: (row) => (
        <div>
          <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '13px' }}>{row.titulo}</div>
          {row.descripcion && (
            <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>{row.descripcion}</div>
          )}
          <div style={{ fontSize: '12px', color: '#059669', fontWeight: 700, marginTop: '4px' }}>
            <i className="fa-solid fa-circle-check" style={{ marginRight: '5px' }}></i>
            Solución: {row.solucionAplicada || 'Reparación completada'}
          </div>
        </div>
      ),
    },
    {
      header: 'MECÁNICO / TALLER',
      accessorKey: 'tallerOMecanico',
      sortable: true,
      width: '150px',
      cell: (row) => (
        <span style={{ fontWeight: 700, color: '#334155', fontSize: '12.5px' }}>
          {row.tallerOMecanico || 'Taller Interno'}
        </span>
      ),
    },
    {
      header: 'COSTO (USD)',
      accessorKey: 'costoTotalUSD',
      sortable: true,
      width: '110px',
      cell: (row) => (
        <strong style={{ color: '#0f172a', fontSize: '13px' }}>
          ${Number(row.costoTotalUSD || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </strong>
      ),
    },
  ];

  return (
    <section id="tab-historial-camiones" className="tab-content" style={{ display: 'block' }}>
      {/* CABECERA COMPACTA */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 m-0">
            <i className="fa-solid fa-truck-wrench text-blue-600"></i>
            Mantenimiento y Evaluación de Flota
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 mb-0">
            Salud operativa por camión (viajes, kilometraje, combustible, días en taller), tareas mecánicas y alertas preventivas.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              refetchMants();
              refetchIncidentes();
              refetchAlertas();
              refetchEvaluacion();
            }}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <i className={`fa-solid fa-arrows-rotate ${loadingEvaluacion || loadingMants ? 'fa-spin' : ''}`}></i> Actualizar
          </button>
          {canCreate && (
            <button
              type="button"
              onClick={() => setModalNuevaTarea(true)}
              className="h-9 px-3.5 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-bell"></i> Notificar Avería
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={abrirModalCrear}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-xs inline-flex items-center gap-1.5 cursor-pointer border-0"
            >
              <i className="fa-solid fa-plus"></i> Registrar Servicio
            </button>
          )}
        </div>
      </div>

      {/* TARJETAS DE INDICADORES (KPIS CLICABLES) */}
      <div className="tzl-kpi-focus grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 mb-5">
        <div
          onClick={() => setActiveTab('evaluacion_flota')}
          role="button"
          tabIndex={0}
          className={`kpi-card glass-blue cursor-pointer transition-all ${activeTab === 'evaluacion_flota' ? 'ring-2 ring-blue-500' : ''}`}
        >
          <div className="kpi-icon-wrap">
            <i className="fa-solid fa-truck"></i>
          </div>
          <div className="kpi-content">
            <span className="kpi-title">Flota Operativa</span>
            <div className="kpi-value">{camionesOperativosCount} <span className="text-xs font-bold text-slate-500">/ {camiones.length}</span></div>
            <span className="kpi-foot" style={{ color: totalEvaluarVenta > 0 ? '#dc2626' : '#059669', fontWeight: 700 }}>
              {totalEvaluarVenta > 0 ? `${totalEvaluarVenta} unidad(es) a evaluar venta` : 'Todas las unidades estables'}
            </span>
          </div>
        </div>

        <div
          onClick={() => setActiveTab('tareas_mecanico')}
          role="button"
          tabIndex={0}
          className={`kpi-card glass-amber cursor-pointer transition-all ${activeTab === 'tareas_mecanico' ? 'ring-2 ring-amber-500' : ''}`}
        >
          <div className="kpi-icon-wrap">
            <i className="fa-solid fa-wrench"></i>
          </div>
          <div className="kpi-content">
            <span className="kpi-title">En Taller / Pendientes</span>
            <div className="kpi-value">{totalEnTaller}</div>
            <span className="kpi-foot">{totalReportados} averías reportadas</span>
          </div>
        </div>

        <div
          onClick={() => setActiveTab('alertas')}
          role="button"
          tabIndex={0}
          className={`kpi-card glass-red cursor-pointer transition-all ${activeTab === 'alertas' ? 'ring-2 ring-rose-500' : ''}`}
        >
          <div className="kpi-icon-wrap">
            <i className="fa-solid fa-triangle-exclamation"></i>
          </div>
          <div className="kpi-content">
            <span className="kpi-title">Alertas Preventivas</span>
            <div className="kpi-value">{alertas.length}</div>
            <span className="kpi-foot" style={{ color: totalAlertasCriticas > 0 ? '#dc2626' : '#64748b', fontWeight: 700 }}>
              {totalAlertasCriticas} vencidas / críticas
            </span>
          </div>
        </div>

        <div
          onClick={() => setActiveTab('mantenimientos')}
          role="button"
          tabIndex={0}
          className={`kpi-card glass-emerald cursor-pointer transition-all ${activeTab === 'mantenimientos' ? 'ring-2 ring-emerald-500' : ''}`}
        >
          <div className="kpi-icon-wrap">
            <i className="fa-solid fa-dollar-sign"></i>
          </div>
          <div className="kpi-content">
            <span className="kpi-title">Costo Invertido (USD)</span>
            <div className="kpi-value">${costoTotalUSD.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            <span className="kpi-foot">{mantenimientos.length} eventos registrados</span>
          </div>
        </div>
      </div>

      {/* SUB-PESTAÑAS LIMPIAS */}
      <div className="flex flex-wrap gap-1.5 mb-4 border-b-2 border-slate-200 pb-0.5">
        {[
          { id: 'evaluacion_flota' as const, label: 'Salud y Evaluación de Flota', count: evaluacionFlota.length, icon: 'fa-heart-pulse', activeColor: '#0284c7' },
          { id: 'tareas_mecanico' as const, label: 'Tareas del Mecánico', count: tareasPendientesMecanico.length, icon: 'fa-wrench', activeColor: '#dc2626' },
          { id: 'tareas_completadas' as const, label: 'Completadas', count: tareasCompletadasMecanico.length, icon: 'fa-circle-check', activeColor: '#059669' },
          { id: 'mantenimientos' as const, label: 'Bitácora General', count: mantenimientos.length, icon: 'fa-clipboard-list', activeColor: '#2563eb' },
          { id: 'alertas' as const, label: 'Alertas Preventivas', count: alertas.length, icon: 'fa-triangle-exclamation', activeColor: '#d97706' },
        ].map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              style={{
                border: 'none',
                borderBottom: isActive ? `3px solid ${tab.activeColor}` : '3px solid transparent',
                background: 'transparent',
                fontWeight: 800,
                fontSize: '13px',
                color: isActive ? tab.activeColor : '#64748b',
                padding: '8px 14px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
              }}
            >
              <i className={`fa-solid ${tab.icon}`}></i>
              <span>{tab.label}</span>
              <span
                style={{
                  background: isActive ? `${tab.activeColor}18` : '#f1f5f9',
                  color: isActive ? tab.activeColor : '#475569',
                  padding: '1px 7px',
                  borderRadius: '999px',
                  fontSize: '11px',
                  fontWeight: 800,
                }}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {activeTab === 'evaluacion_flota' ? (
        <div className="tzl-tab-crossfade space-y-4">
          {/* FILTROS RÁPIDOS DE DECISIÓN DE FLOTA */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'TODOS' as const, label: `Todos (${evaluacionFlota.length})`, activeCls: 'bg-slate-900 text-white' },
                { id: 'EVALUAR_VENTA' as const, label: `Evaluar Venta (${evaluacionFlota.filter((e) => e.recomendacion === 'EVALUAR_VENTA').length})`, activeCls: 'bg-rose-600 text-white' },
                { id: 'MONITOREAR' as const, label: `Monitorear (${evaluacionFlota.filter((e) => e.recomendacion === 'MONITOREAR').length})`, activeCls: 'bg-amber-600 text-white' },
                { id: 'CONSERVAR' as const, label: `Conservar (${evaluacionFlota.filter((e) => e.recomendacion === 'CONSERVAR').length})`, activeCls: 'bg-emerald-600 text-white' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFiltroRecomendacion(f.id)}
                  className={`h-8 px-3 rounded-lg text-xs font-extrabold cursor-pointer border transition-all ${
                    filtroRecomendacion === f.id
                      ? `${f.activeCls} border-transparent`
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-500">
              Índice 0–100 ponderado por: <strong>Días en Taller (35%)</strong> · <strong>Fallas Repetidas (30%)</strong> · <strong>Costo Taller (20%)</strong> · <strong>Km, Combustible y Aceite (15%)</strong>
            </span>
          </div>

          {loadingEvaluacion ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-slate-500 text-sm">
              <i className="fa-solid fa-spinner fa-spin mr-2"></i> Analizando viajes, kilometraje, combustible y días en taller...
            </div>
          ) : evaluacionFiltrada.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-slate-500 text-sm">
              No hay camiones en esta categoría.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {evaluacionFiltrada.map((c) => {
                const esVenta = c.recomendacion === 'EVALUAR_VENTA';
                const esMonitorear = c.recomendacion === 'MONITOREAR';
                const badgeBg = esVenta ? '#fef2f2' : esMonitorear ? '#fffbeb' : '#ecfdf5';
                const badgeColor = esVenta ? '#dc2626' : esMonitorear ? '#b45309' : '#059669';
                const badgeBorder = esVenta ? '#fecaca' : esMonitorear ? '#fde68a' : '#a7f3d0';
                const badgeLabel = esVenta ? 'EVALUAR VENTA' : esMonitorear ? 'MONITOREAR' : 'CONSERVAR';
                const barColor = esVenta ? '#ef4444' : esMonitorear ? '#f59e0b' : '#10b981';

                return (
                  <div
                    key={c.camionId}
                    className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col gap-3"
                    style={{ borderLeft: `5px solid ${barColor}` }}
                  >
                    {/* CABECERA CAMIÓN + VEREDICTO */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-base font-black font-mono text-slate-900">{c.placa}</span>
                          <span className="text-xs font-bold text-slate-600">{limpiarMarcaModelo(c)}</span>
                          {c.anio && <span className="text-[11px] font-semibold text-slate-400">({c.anio})</span>}
                          <button
                            type="button"
                            onClick={() => setExpedienteCamionId(c.camionId)}
                            className="text-[10.5px] font-extrabold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 cursor-pointer"
                            title="Abrir Expediente Integral (Taller, Combustible, Repuestos y Fotos)"
                          >
                            <i className="fa-solid fa-folder-open mr-1"></i>Expediente
                          </button>
                          {c.estado?.toUpperCase() === 'MANTENIMIENTO' && (
                            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                              EN TALLER
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Chofer: <strong className="text-slate-700">{c.choferNombre || 'Sin chofer asignado'}</strong> · Cap:{' '}
                          <strong className="text-slate-700">{(c.capacidadLitros || 0).toLocaleString('es-VE')} L</strong>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span
                          style={{
                            background: badgeBg,
                            color: badgeColor,
                            border: `1px solid ${badgeBorder}`,
                            padding: '3px 10px',
                            borderRadius: '999px',
                            fontSize: '11px',
                            fontWeight: 900,
                            display: 'inline-block',
                          }}
                        >
                          {badgeLabel}
                        </span>
                        <div className="text-[11px] font-bold text-slate-500 mt-1">
                          Salud: <strong style={{ color: badgeColor }}>{c.puntajeSalud}/100</strong>
                        </div>
                      </div>
                    </div>

                    {/* BARRA DE SALUD */}
                    <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        style={{
                          width: `${c.puntajeSalud}%`,
                          height: '100%',
                          background: barColor,
                          borderRadius: '999px',
                        }}
                      />
                    </div>

                    {/* 5 MÉTRICAS CLAVE SOLICITADAS */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
                        <div className="text-[10px] font-bold text-slate-500 uppercase">Viajes</div>
                        <div className="text-base font-black text-slate-900 font-mono">{c.totalViajes.toLocaleString('es-VE')}</div>
                        <div className="text-[10.5px] text-slate-500">{c.viajesUltimos90Dias} en 90 días</div>
                      </div>

                      <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
                        <div className="text-[10px] font-bold text-slate-500 uppercase">Kilometraje</div>
                        <div className="text-base font-black text-slate-900 font-mono">
                          {c.odometroActualKm > 0 ? `${c.odometroActualKm.toLocaleString('es-VE')}` : '—'}
                        </div>
                        <div className="text-[10.5px] text-slate-500">
                          {c.odometroActualKm > 0 ? 'Km odómetro' : 'Sin lectura Km'}
                        </div>
                      </div>

                      <div className="bg-sky-50/70 border border-sky-200/80 rounded-xl p-2.5">
                        <div className="text-[10px] font-bold text-sky-700 uppercase">Combustible</div>
                        <div className="text-base font-black text-sky-900 font-mono">
                          {c.totalLitrosCombustible.toLocaleString('es-VE')} L
                        </div>
                        <div className="text-[10.5px] text-sky-700">
                          {c.litrosPorViaje > 0 ? `${c.litrosPorViaje} L/viaje` : `${c.despachosCombustible} desp.`}
                        </div>
                      </div>

                      <div className="bg-purple-50/70 border border-purple-200/80 rounded-xl p-2.5">
                        <div className="text-[10px] font-bold text-purple-700 uppercase">Aceite / Lub.</div>
                        <div className="text-base font-black text-purple-900 font-mono">
                          {(c.totalAceiteUnidades || 0).toLocaleString('es-VE')} <span className="text-[11px] font-bold">u.</span>
                        </div>
                        <div className="text-[10.5px] text-purple-700">
                          {c.cambiosAceiteCount || 0} cambios · ${(c.costoAceiteUSD || 0).toFixed(0)}
                        </div>
                      </div>

                      <div
                        className="rounded-xl p-2.5 border"
                        style={{
                          background: c.diasEnTaller >= 10 ? '#fef2f2' : '#fffbeb',
                          borderColor: c.diasEnTaller >= 10 ? '#fecaca' : '#fde68a',
                        }}
                      >
                        <div className="text-[10px] font-bold uppercase" style={{ color: c.diasEnTaller >= 10 ? '#b91c1c' : '#92400e' }}>
                          Días Taller
                        </div>
                        <div className="text-base font-black font-mono" style={{ color: c.diasEnTaller >= 10 ? '#dc2626' : '#b45309' }}>
                          {c.diasEnTaller} d
                        </div>
                        <div className="text-[10.5px]" style={{ color: c.diasEnTaller >= 10 ? '#b91c1c' : '#92400e' }}>
                          {c.eventosCorrectivos} fallas · ${c.costoMantenimientoUSD.toFixed(0)}
                        </div>
                      </div>
                    </div>

                    {/* FACTORES DE ANÁLISIS */}
                    <div className="bg-slate-50/80 border border-slate-200/70 rounded-xl px-3 py-2 space-y-1">
                      <div className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider">
                        Factores de Evaluación
                      </div>
                      <ul className="m-0 pl-4 text-xs text-slate-700 space-y-0.5">
                        {(c.factoresAlerta || []).map((f, idx) => (
                          <li key={idx}>{f}</li>
                        ))}
                      </ul>
                    </div>

                    {/* ACCIONES RÁPIDAS */}
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                      <span className="text-[11px] text-slate-500 truncate">
                        {c.ultimoMantenimientoTitulo
                          ? `Último: ${c.ultimoMantenimientoTitulo}`
                          : 'Sin mantenimientos registrados'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setFiltroCamion(String(c.camionId));
                            setActiveTab('mantenimientos');
                          }}
                          className="h-7 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold cursor-pointer"
                        >
                          Ver Bitácora
                        </button>
                        {canCreate && (
                          <button
                            type="button"
                            onClick={() => {
                              setModoEdicionId(null);
                              setForm({
                                ...initialForm,
                                camionId: c.camionId,
                                odometroKm: c.odometroActualKm || undefined,
                              });
                              setModalAbierto(true);
                            }}
                            className="h-7 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold border-0 cursor-pointer"
                          >
                            + Servicio
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : activeTab === 'tareas_mecanico' ? (
        <DataTable
          data={tareasPendientesMecanico}
          columns={columnsIncidentes}
          isLoading={loadingIncidentes}
          searchPlaceholder="Buscar tarea pendiente del mecánico por camión, chofer o avería..."
          exportFileName="tareas_pendientes_mecanico"
        />
      ) : activeTab === 'tareas_completadas' ? (
        <DataTable
          data={tareasCompletadasMecanico}
          columns={columnsCompletadas}
          isLoading={loadingIncidentes}
          searchPlaceholder="Buscar tarea completada por camión, mecánico o solución aplicada..."
          exportFileName="historial_tareas_completadas_taller"
        />
      ) : activeTab === 'mantenimientos' ? (
        /* TABLA PRINCIPAL DE MANTENIMIENTOS */
        <DataTable
          data={mantenimientos}
          columns={columns}
          isLoading={loadingMants}
          searchPlaceholder="Buscar por placa, título de servicio, taller..."
          exportFileName="mantenimiento_flota"
          searchFilter={(row, term) =>
            Boolean(
              (row.camionPlaca && row.camionPlaca.toLowerCase().includes(term)) ||
              (row.titulo && row.titulo.toLowerCase().includes(term)) ||
              (row.tallerOMecanico && row.tallerOMecanico.toLowerCase().includes(term)) ||
              (row.tipoEvento && row.tipoEvento.toLowerCase().includes(term))
            )
          }
          actions={
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ minWidth: '210px' }}>
                <SearchableSelect
                  options={[{ value: '', label: '-- Todos los Camiones --' }, ...camionOptions]}
                  value={filtroCamion}
                  onChange={(val) => setFiltroCamion(String(val || ''))}
                  placeholder="-- Todos los Camiones --"
                  allowClear={true}
                />
              </div>

              <div style={{ minWidth: '190px' }}>
                <SearchableSelect
                  options={[{ value: '', label: '-- Todos los Eventos --' }, ...tipoEventoOptions]}
                  value={filtroTipo}
                  onChange={(val) => setFiltroTipo(String(val || ''))}
                  placeholder="-- Todos los Eventos --"
                  allowClear={true}
                />
              </div>

              <div style={{ minWidth: '185px' }}>
                <SearchableSelect
                  options={[{ value: '', label: 'Todos los Estados' }, ...estadoOptions]}
                  value={filtroEstado}
                  onChange={(val) => setFiltroEstado(String(val || ''))}
                  placeholder="Todos los Estados"
                  allowClear={true}
                />
              </div>

              {(filtroCamion || filtroTipo || filtroEstado) && (
                <button
                  type="button"
                  onClick={() => {
                    setFiltroCamion('');
                    setFiltroTipo('');
                    setFiltroEstado('');
                  }}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-solid fa-filter-circle-xmark"></i> Limpiar
                </button>
              )}
            </div>
          }
        />
      ) : (
        /* PANEL DE ALERTAS PREVENTIVAS POR CAMIÓN */
        <div style={{ marginBottom: '24px' }}>
          {loadingAlertas ? (
            <div className="content-card" style={{ padding: '30px', textAlign: 'center', color: '#94a3b8' }}>
              <i className="fa-solid fa-spinner fa-spin" style={{ fontSize: '20px', marginRight: '8px' }}></i>
              Evaluando odómetros y alertas de servicio...
            </div>
          ) : alertas.length === 0 ? (
            <div className="content-card" style={{ padding: '36px', textAlign: 'center', color: '#059669' }}>
              <i className="fa-solid fa-circle-check" style={{ fontSize: '32px', marginBottom: '8px', display: 'block' }}></i>
              <strong style={{ fontSize: '15px' }}>Flota al día</strong>
              <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748b' }}>
                Todos los camiones se encuentran dentro de los rangos de kilometraje permitidos.
              </p>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px' }}>
              {alertas.map((a, idx) => {
                const esCritica = a.proximoKmSugerido != null && a.odometroActualKm >= a.proximoKmSugerido;
                return (
                  <div
                    key={idx}
                    className="content-card"
                    style={{
                      borderLeft: `5px solid ${esCritica ? '#ef4444' : '#f59e0b'}`,
                      padding: '16px 20px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontWeight: 800, color: '#0f172a', fontSize: '14.5px' }}>
                        <i className="fa-solid fa-truck" style={{ color: '#2563eb', marginRight: '6px' }}></i>
                        {a.placa || (a as any).Placa || `Unidad #${a.camionId}`}{' '}
                        <span style={{ fontWeight: 600, color: '#475569', fontSize: '12.5px' }}>
                          ({limpiarMarcaModelo({ marcaModelo: a.marcaModelo || (a as any).MarcaModelo })})
                        </span>
                      </span>
                      <span
                        className="badge"
                        style={{
                          background: esCritica ? '#fef2f2' : a.proximoKmSugerido ? '#fffbeb' : '#f1f5f9',
                          color: esCritica ? '#dc2626' : a.proximoKmSugerido ? '#b45309' : '#475569',
                          border: `1px solid ${esCritica ? '#fecaca' : a.proximoKmSugerido ? '#fde68a' : '#cbd5e1'}`,
                          fontWeight: 800,
                          fontSize: '11px',
                        }}
                      >
                        {esCritica ? 'CRÍTICA' : a.proximoKmSugerido ? 'PRÓXIMA' : 'SIN PREVENTIVO'}
                      </span>
                    </div>
                    <div style={{ fontWeight: 700, color: '#334155', fontSize: '13px', marginBottom: '4px' }}>
                      {a.titulo || a.tipoEvento || 'Sin servicio preventivo programado'}
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '10px' }}>
                      Odómetro: <strong>{(a.odometroActualKm ?? 0).toLocaleString('es-VE')} Km</strong> | Límite:{' '}
                      <strong>{a.proximoKmSugerido ? `${a.proximoKmSugerido.toLocaleString('es-VE')} Km` : 'No definido'}</strong>
                      {a.choferNombre && <span> · Chofer: <strong>{a.choferNombre}</strong></span>}
                    </div>
                    {canCreate && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            setModoEdicionId(null);
                            setForm({
                              ...initialForm,
                              camionId: a.camionId,
                              titulo: `Servicio preventivo: ${a.titulo || a.tipoEvento}`,
                              odometroKm: a.odometroActualKm,
                            });
                            setModalAbierto(true);
                          }}
                          style={{ fontSize: '12px', padding: '4px 12px' }}
                        >
                          <i className="fa-solid fa-wrench"></i> Programar Taller
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MODAL REGISTRAR / EDITAR MANTENIMIENTO */}
      {modalAbierto && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <div className="w-full max-w-[600px] bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="bg-gradient-to-r from-slate-900 to-slate-800 px-5 py-4 text-white flex items-center justify-between rounded-t-2xl shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-500/20 border border-blue-400/40 text-blue-300 flex items-center justify-center text-base shrink-0">
                  <i className="fa-solid fa-wrench"></i>
                </div>
                <div>
                  <h3 className="m-0 text-base font-extrabold text-white">
                    {modoEdicionId ? 'Editar Evento de Mantenimiento' : 'Registrar Servicio de Mantenimiento'}
                  </h3>
                  <p className="m-0 text-xs text-slate-300">
                    Bitácora preventiva o correctiva vinculada al odómetro de la unidad
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={cerrarModal}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white border-0 flex items-center justify-center text-base cursor-pointer"
                aria-label="Cerrar"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (form.camionId === 0 || !form.titulo.trim()) {
                  toast.error('Complete el camión y título del evento');
                  return;
                }
                mutationGuardar.mutate(form);
              }}
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 overflow-y-auto space-y-3.5">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Camión Cisterna *
                  </label>
                  <SearchableSelect
                    options={camionOptions}
                    value={form.camionId || ''}
                    onChange={(val) => setForm({ ...form, camionId: Number(val) || 0 })}
                    placeholder="-- Seleccionar Camión Cisterna --"
                    allowClear={false}
                    required
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Tipo de Evento *
                  </label>
                  <SearchableSelect
                    options={tipoEventoOptions}
                    value={form.tipoEvento}
                    onChange={(val) => setForm({ ...form, tipoEvento: String(val || 'PREVENTIVO') })}
                    allowClear={false}
                    required
                  />
                </div>
              </div>

              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  Título del Servicio *
                </label>
                <input
                  type="text"
                  className="form-input"
                  required
                  placeholder="Ej: Cambio de aceite 15W40 y filtros de diésel"
                  value={form.titulo}
                  onChange={(e) => setForm({ ...form, titulo: e.target.value })}
                  style={{ height: '38px', fontWeight: 600 }}
                />
              </div>

              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  Descripción / Detalles Técnicos
                </label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Detalles del trabajo realizado, repuestos usados, etc."
                  value={form.descripcion}
                  onChange={(e) => setForm({ ...form, descripcion: e.target.value })}
                  style={{ height: '38px' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Fecha del Evento *
                  </label>
                  <input
                    type="date"
                    className="form-input"
                    required
                    value={form.fechaEvento}
                    onChange={(e) => setForm({ ...form, fechaEvento: e.target.value })}
                    style={{ height: '38px' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Odómetro Actual (Km)
                  </label>
                  <input
                    type="number"
                    className="form-input"
                    placeholder="Ej: 145000"
                    value={form.odometroKm || ''}
                    onChange={(e) => setForm({ ...form, odometroKm: e.target.value ? Number(e.target.value) : undefined })}
                    style={{ height: '38px', fontWeight: 700 }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Próximo Servicio (Km)
                  </label>
                  <input
                    type="number"
                    className="form-input"
                    placeholder="Ej: 155000"
                    value={form.proximoKmSugerido || ''}
                    onChange={(e) => setForm({ ...form, proximoKmSugerido: e.target.value ? Number(e.target.value) : undefined })}
                    style={{ height: '38px' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Próxima Fecha Sugerida
                  </label>
                  <input
                    type="date"
                    className="form-input"
                    value={form.proximaFechaSugerida || ''}
                    onChange={(e) => setForm({ ...form, proximaFechaSugerida: e.target.value || undefined })}
                    style={{ height: '38px' }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Taller / Mecánico
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Ej: Taller Mecánico Central"
                    value={form.tallerOMecanico || ''}
                    onChange={(e) => setForm({ ...form, tallerOMecanico: e.target.value })}
                    style={{ height: '38px' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Costo Total (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    className="form-input"
                    placeholder="0.00"
                    value={form.costoTotalUSD || ''}
                    onChange={(e) => setForm({ ...form, costoTotalUSD: Number(e.target.value) || 0 })}
                    style={{ height: '38px', fontWeight: 800, color: '#059669' }}
                  />
                </div>
              </div>

              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  Estado del Mantenimiento *
                </label>
                <SearchableSelect
                  options={estadoOptions}
                  value={form.estado}
                  onChange={(val) => setForm({ ...form, estado: String(val || 'RESUELTO') })}
                  allowClear={false}
                  required
                />
              </div>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 rounded-b-2xl flex justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={cerrarModal}
                  className="h-9 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={mutationGuardar.isPending}
                  className="h-9 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 border-0 cursor-pointer disabled:opacity-60"
                >
                  <i className="fa-solid fa-floppy-disk"></i>
                  {mutationGuardar.isPending ? 'Guardando...' : modoEdicionId ? 'Actualizar' : 'Guardar Servicio'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* MODAL NOTIFICAR NUEVA TAREA / AVERÍA AL MECÁNICO (ADMIN -> TALLER) */}
      {modalNuevaTarea && (
        <div
          className="fixed inset-0 z-[1000] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setModalNuevaTarea(false)}
        >
          <div
            className="w-full max-w-[520px] bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-gradient-to-r from-rose-950 to-slate-900 px-5 py-4 text-white flex items-center justify-between rounded-t-2xl shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-300 flex items-center justify-center text-base shrink-0">
                  <i className="fa-solid fa-bell"></i>
                </div>
                <div>
                  <h3 className="m-0 text-base font-extrabold text-white">
                    Notificar Avería / Tarea al Mecánico
                  </h3>
                  <p className="m-0 text-xs text-rose-200/90">
                    Envía una orden directa al tablero de tareas pendientes de taller
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalNuevaTarea(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white border-0 flex items-center justify-center text-base cursor-pointer"
                aria-label="Cerrar"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!formNuevaTarea.camionId || !formNuevaTarea.titulo.trim()) {
                  toast.error('Selecciona un camión e ingresa el título de la tarea.');
                  return;
                }
                mutationReportarTarea.mutate({
                  camionId: Number(formNuevaTarea.camionId),
                  titulo: formNuevaTarea.titulo.trim(),
                  descripcion: formNuevaTarea.descripcion.trim() || formNuevaTarea.titulo.trim(),
                  urgencia: formNuevaTarea.urgencia,
                  odometroKm: formNuevaTarea.odometroKm ? Number(formNuevaTarea.odometroKm) : undefined,
                  fotoUrl: formNuevaTarea.fotoUrl || undefined,
                });
              }}
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 overflow-y-auto space-y-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Camión / Unidad *</label>
                  <SearchableSelect
                    options={camionOptions}
                    value={formNuevaTarea.camionId}
                    onChange={(val) => setFormNuevaTarea((p) => ({ ...p, camionId: String(val || '') }))}
                    placeholder="Buscar placa o chofer..."
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">Urgencia *</label>
                    <SearchableSelect
                      options={[
                        { value: 'CRITICA', label: 'CRÍTICA (Urgente)' },
                        { value: 'ALTA', label: 'ALTA' },
                        { value: 'MEDIA', label: 'MEDIA' },
                        { value: 'BAJA', label: 'BAJA' },
                      ]}
                      value={formNuevaTarea.urgencia}
                      onChange={(val) => setFormNuevaTarea((p) => ({ ...p, urgencia: String(val || 'ALTA') }))}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">Odómetro actual (Km)</label>
                    <input
                      type="number"
                      className="form-input w-full h-10 rounded-lg font-mono"
                      value={formNuevaTarea.odometroKm}
                      onChange={(e) => setFormNuevaTarea((p) => ({ ...p, odometroKm: e.target.value }))}
                      placeholder="Opcional"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Título de la Tarea / Avería *</label>
                  <input
                    type="text"
                    className="form-input w-full h-10 rounded-lg"
                    value={formNuevaTarea.titulo}
                    onChange={(e) => setFormNuevaTarea((p) => ({ ...p, titulo: e.target.value }))}
                    placeholder="Ej: Revisión de frenos delanteros / Fuga de gasoil"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Detalle / Instrucciones para el Mecánico</label>
                  <textarea
                    className="form-input w-full px-3 py-2 rounded-lg text-sm"
                    rows={3}
                    value={formNuevaTarea.descripcion}
                    onChange={(e) => setFormNuevaTarea((p) => ({ ...p, descripcion: e.target.value }))}
                    placeholder="Describe el problema, prioridad o repuestos a revisar..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Foto de la Avería / Evidencia (Opcional)</label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const r = new FileReader();
                      r.onload = () => setFormNuevaTarea((p) => ({ ...p, fotoUrl: String(r.result || '') }));
                      r.readAsDataURL(f);
                    }}
                    className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-amber-50 file:text-amber-800 hover:file:bg-amber-100"
                  />
                  {formNuevaTarea.fotoUrl && (
                    <div className="mt-2 flex items-center gap-3">
                      <img src={formNuevaTarea.fotoUrl} alt="Preview" className="h-16 w-24 object-cover rounded-lg border border-slate-200" />
                      <button
                        type="button"
                        onClick={() => setFormNuevaTarea((p) => ({ ...p, fotoUrl: '' }))}
                        className="text-xs font-bold text-rose-600 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-lg cursor-pointer"
                      >
                        Quitar
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 rounded-b-2xl flex justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setModalNuevaTarea(false)}
                  className="h-9 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={mutationReportarTarea.isPending}
                  className="h-9 px-5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 border-0 cursor-pointer disabled:opacity-60"
                >
                  <i className="fa-solid fa-paper-plane"></i>
                  {mutationReportarTarea.isPending ? 'Enviando...' : 'Enviar al Mecánico'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ExpedienteCamionModal
        camionId={expedienteCamionId}
        onClose={() => setExpedienteCamionId(null)}
      />
      {lightbox && (
        <ImagenLightboxModal
          src={lightbox.src}
          title={lightbox.title}
          onClose={() => setLightbox(null)}
        />
      )}
    </section>
  );
};
