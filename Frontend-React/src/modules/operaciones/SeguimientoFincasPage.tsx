import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  parseFotosEvidenciaFinca,
  seguimientoFincasApi,
  type CategoriaIncidenciaFincaDto,
  type FotoEvidenciaItem,
  type GuardarCategoriaIncidenciaDto,
  type GuardarSeguimientoFincaDto,
  type RankingFincaProblematicaDto,
  type ResumenSeguimientoFincasDto,
  type SeguimientoFincaItemDto,
} from '@/api/seguimientoFincas.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect, type SelectOption } from '@/components/common/SearchableSelect';
import { FincaSelect } from '@/components/selectors';
import { ImagenLightboxModal } from '@/modules/operaciones/components/ImagenLightboxModal';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import { confirmDeleteOrDeactivate } from '@/lib/sweetalert';

const ESTADO_META: Record<string, { label: string; bg: string; fg: string; border: string; icon: string }> = {
  ABIERTO: {
    label: 'Abierto',
    bg: '#fef2f2',
    fg: '#b91c1c',
    border: '#fecaca',
    icon: 'fa-circle-exclamation',
  },
  EN_SEGUIMIENTO: {
    label: 'En Seguimiento',
    bg: '#fffbeb',
    fg: '#b45309',
    border: '#fde68a',
    icon: 'fa-eye',
  },
  RESUELTO: {
    label: 'Resuelto',
    bg: '#ecfdf5',
    fg: '#047857',
    border: '#a7f3d0',
    icon: 'fa-circle-check',
  },
};

const SEVERIDAD_META: Record<string, { label: string; bg: string; fg: string }> = {
  CRITICA: { label: 'Crítica', bg: '#fee2e2', fg: '#991b1b' },
  MEDIA: { label: 'Media', bg: '#fef3c7', fg: '#92400e' },
  BAJA: { label: 'Baja', bg: '#e0f2fe', fg: '#075985' },
};

const COLOR_PRESETS = ['#dc2626', '#b91c1c', '#ea580c', '#d97706', '#f59e0b', '#059669', '#0284c7', '#7c3aed', '#64748b'];

const formatFechaCorta = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

const formatHoraCorta = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true });
};

const leerArchivoBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const normalizarTelefonoWa = (raw?: string | null): string | null => {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7) return null;
  if (digits.startsWith('0') && digits.length === 11) return `58${digits.slice(1)}`;
  return digits;
};

export const SeguimientoFincasPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { canCreate, canEdit, canDelete } = useModulePermissions('SEGUIMIENTO_FINCAS');

  const [tabActiva, setTabActiva] = useState<'HISTORIAL' | 'RANKING'>('HISTORIAL');

  // Filtros
  const [fincaIdFiltro, setFincaIdFiltro] = useState<number>(0);
  const [categoriaIdFiltro, setCategoriaIdFiltro] = useState<number>(0);
  const [estadoFiltro, setEstadoFiltro] = useState<string>('TODOS');
  const [severidadFiltro, setSeveridadFiltro] = useState<string>('TODAS');
  const [fechaInicio, setFechaInicio] = useState<string>('');
  const [fechaFin, setFechaFin] = useState<string>('');
  const [soloConFotos, setSoloConFotos] = useState<boolean>(false);

  // Lightbox
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);

  // Modal Gestionar / Crear Caso (<dialog> nativo top-layer)
  const casoDialogRef = useRef<HTMLDialogElement>(null);
  const casoTitleId = useId();
  const [casoModalAbierto, setCasoModalAbierto] = useState(false);
  const [casoEditando, setCasoEditando] = useState<SeguimientoFincaItemDto | null>(null);
  const [formCaso, setFormCaso] = useState<{
    fincaId: number;
    categoriaId: number | '';
    severidad: 'BAJA' | 'MEDIA' | 'CRITICA';
    estado: 'ABIERTO' | 'EN_SEGUIMIENTO' | 'RESUELTO';
    descripcion: string;
    fotosEvidencia: FotoEvidenciaItem[];
    notaSeguimiento: string;
    notaResolucion: string;
    fotoResolucion: string | null;
    eliminarFotoResolucion: boolean;
  }>({
    fincaId: 0,
    categoriaId: '',
    severidad: 'MEDIA',
    estado: 'ABIERTO',
    descripcion: '',
    fotosEvidencia: [],
    notaSeguimiento: '',
    notaResolucion: '',
    fotoResolucion: null,
    eliminarFotoResolucion: false,
  });

  // Modal Categorías / Etiquetas Rápidas (<dialog> nativo top-layer)
  const catDialogRef = useRef<HTMLDialogElement>(null);
  const catTitleId = useId();
  const [catModalAbierto, setCatModalAbierto] = useState(false);
  const [catEditId, setCatEditId] = useState<number | null>(null);
  const [formCat, setFormCat] = useState<GuardarCategoriaIncidenciaDto>({
    nombre: '',
    severidadDefault: 'MEDIA',
    colorHex: '#d97706',
    orden: 10,
    activo: true,
  });

  // Queries
  const { data: categorias = [] } = useQuery<CategoriaIncidenciaFincaDto[]>({
    queryKey: ['seguimiento-fincas-categorias'],
    queryFn: () => seguimientoFincasApi.getCategorias(false),
    staleTime: 1000 * 60 * 3,
  });

  const categoriasActivas = useMemo(() => categorias.filter((c) => c.activo), [categorias]);

  const { data: resumen, isLoading } = useQuery<ResumenSeguimientoFincasDto>({
    queryKey: [
      'seguimiento-fincas-resumen',
      fincaIdFiltro,
      categoriaIdFiltro,
      estadoFiltro,
      severidadFiltro,
      fechaInicio,
      fechaFin,
      soloConFotos,
    ],
    queryFn: () =>
      seguimientoFincasApi.getResumen({
        fincaId: fincaIdFiltro > 0 ? fincaIdFiltro : undefined,
        categoriaId: categoriaIdFiltro > 0 ? categoriaIdFiltro : undefined,
        estado: estadoFiltro !== 'TODOS' ? estadoFiltro : undefined,
        severidad: severidadFiltro !== 'TODAS' ? severidadFiltro : undefined,
        fechaInicio: fechaInicio || undefined,
        fechaFin: fechaFin || undefined,
        soloConFotos,
      }),
  });

  const kpis = resumen?.kpis || {
    totalObservaciones: 0,
    abiertos: 0,
    enSeguimiento: 0,
    resueltos: 0,
    criticosAbiertos: 0,
    fincasAfectadas: 0,
    fincasReincidentes: 0,
    conFotos: 0,
  };
  const items = resumen?.items || [];
  const rankingFincas = resumen?.rankingFincas || [];

  // Sincronización nativa <dialog> showModal() / close()
  useEffect(() => {
    const dlg = casoDialogRef.current;
    if (!dlg) return;
    if (casoModalAbierto && !dlg.open) dlg.showModal();
    if (!casoModalAbierto && dlg.open) dlg.close();
  }, [casoModalAbierto]);

  useEffect(() => {
    const dlg = catDialogRef.current;
    if (!dlg) return;
    if (catModalAbierto && !dlg.open) dlg.showModal();
    if (!catModalAbierto && dlg.open) dlg.close();
  }, [catModalAbierto]);

  // Mutaciones
  const guardarCasoMutation = useMutation({
    mutationFn: async () => {
      const payload: GuardarSeguimientoFincaDto = {
        fincaId: formCaso.fincaId,
        controlRutaId: casoEditando?.controlRutaId ?? null,
        rutaRecoleccionId: casoEditando?.rutaRecoleccionId ?? null,
        categoriaId: formCaso.categoriaId ? Number(formCaso.categoriaId) : null,
        severidad: formCaso.severidad,
        estado: formCaso.estado,
        descripcion: formCaso.descripcion.trim() || null,
        fotosEvidenciaJson: JSON.stringify(formCaso.fotosEvidencia || []),
        notaSeguimiento: formCaso.notaSeguimiento.trim() || null,
        notaResolucion: formCaso.notaResolucion.trim() || null,
        fotoResolucion: formCaso.eliminarFotoResolucion ? null : formCaso.fotoResolucion,
        eliminarFotoResolucion: formCaso.eliminarFotoResolucion,
      };
      if (casoEditando && casoEditando.id > 0) {
        return seguimientoFincasApi.actualizarSeguimiento(casoEditando.id, payload);
      }
      return seguimientoFincasApi.guardarSeguimiento(payload);
    },
    onSuccess: () => {
      toast.success('Seguimiento de finca guardado correctamente.');
      queryClient.invalidateQueries({ queryKey: ['seguimiento-fincas-resumen'] });
      queryClient.invalidateQueries({ queryKey: ['historial-seguimiento-finca'] });
      setCasoModalAbierto(false);
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || 'Error al guardar seguimiento.');
    },
  });

  const eliminarCasoMutation = useMutation({
    mutationFn: (id: number) => seguimientoFincasApi.eliminarSeguimiento(id),
    onSuccess: () => {
      toast.success('Registro de seguimiento eliminado.');
      queryClient.invalidateQueries({ queryKey: ['seguimiento-fincas-resumen'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'No se pudo eliminar el registro.'),
  });

  const guardarCatMutation = useMutation({
    mutationFn: async () => {
      if (catEditId) return seguimientoFincasApi.actualizarCategoria(catEditId, formCat);
      return seguimientoFincasApi.crearCategoria(formCat);
    },
    onSuccess: () => {
      toast.success(catEditId ? 'Categoría actualizada.' : 'Categoría creada.');
      queryClient.invalidateQueries({ queryKey: ['seguimiento-fincas-categorias'] });
      setCatEditId(null);
      setFormCat({ nombre: '', severidadDefault: 'MEDIA', colorHex: '#d97706', orden: categorias.length + 1, activo: true });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al guardar categoría.'),
  });

  const eliminarCatMutation = useMutation({
    mutationFn: (id: number) => seguimientoFincasApi.eliminarCategoria(id),
    onSuccess: () => {
      toast.success('Categoría actualizada/eliminada.');
      queryClient.invalidateQueries({ queryKey: ['seguimiento-fincas-categorias'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al eliminar categoría.'),
  });

  // Abrir modales
  const abrirNuevoCaso = () => {
    setCasoEditando(null);
    setFormCaso({
      fincaId: fincaIdFiltro > 0 ? fincaIdFiltro : 0,
      categoriaId: '',
      severidad: 'MEDIA',
      estado: 'ABIERTO',
      descripcion: '',
      fotosEvidencia: [],
      notaSeguimiento: '',
      notaResolucion: '',
      fotoResolucion: null,
      eliminarFotoResolucion: false,
    });
    setCasoModalAbierto(true);
  };

  const abrirGestionarCaso = (item: SeguimientoFincaItemDto) => {
    setCasoEditando(item);
    setFormCaso({
      fincaId: item.fincaId,
      categoriaId: item.categoriaId || '',
      severidad: (['BAJA', 'MEDIA', 'CRITICA'].includes(item.severidad) ? item.severidad : 'MEDIA') as any,
      estado: (['ABIERTO', 'EN_SEGUIMIENTO', 'RESUELTO'].includes(item.estado) ? item.estado : 'ABIERTO') as any,
      descripcion: item.descripcion || '',
      fotosEvidencia: parseFotosEvidenciaFinca(item.fotosEvidenciaJson),
      notaSeguimiento: item.notaSeguimiento || '',
      notaResolucion: item.notaResolucion || '',
      fotoResolucion: item.fotoResolucion || null,
      eliminarFotoResolucion: false,
    });
    setCasoModalAbierto(true);
  };

  const enviarWhatsAppPropietario = (item: SeguimientoFincaItemDto) => {
    const tel = normalizarTelefonoWa(item.propietarioTelefono);
    const est = ESTADO_META[item.estado]?.label || item.estado;
    const msg = [
      `Hola${item.propietarioNombre ? ` ${item.propietarioNombre}` : ''}, le escribimos sobre un reporte registrado en *${item.fincaNombre}* (${formatFechaCorta(item.fechaReporte)}):`,
      item.categoriaNombre ? `• *Tipo:* ${item.categoriaNombre}` : null,
      item.descripcion ? `• *Observación:* ${item.descripcion}` : null,
      item.esAcida ? `• *Alerta:* Leche marcada como ÁCIDA` : null,
      item.notaSeguimiento ? `• *Seguimiento:* ${item.notaSeguimiento}` : null,
      `• *Estado:* ${est}`,
      `Agradecemos su apoyo para corregir esta novedad. 🙏`,
    ]
      .filter(Boolean)
      .join('\n');

    const url = tel
      ? `https://wa.me/${tel}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  // Opciones SearchableSelect
  const categoriaOptions: SelectOption[] = useMemo(
    () => [
      { value: 0, label: 'Todas las categorías' },
      ...categoriasActivas.map((c) => ({
        value: c.id,
        label: c.nombre,
        subLabel: `Severidad sugerida: ${c.severidadDefault}`,
      })),
    ],
    [categoriasActivas]
  );

  const categoriaFormOptions: SelectOption[] = useMemo(
    () =>
      categoriasActivas.map((c) => ({
        value: c.id,
        label: c.nombre,
        subLabel: `Severidad sugerida: ${c.severidadDefault}`,
      })),
    [categoriasActivas]
  );

  const estadoOptions: SelectOption[] = [
    { value: 'TODOS', label: 'Todos los estados' },
    { value: 'ABIERTO', label: '🔴 Abierto' },
    { value: 'EN_SEGUIMIENTO', label: '🟡 En Seguimiento' },
    { value: 'RESUELTO', label: '🟢 Resuelto' },
  ];

  const severidadOptions: SelectOption[] = [
    { value: 'TODAS', label: 'Todas las severidades' },
    { value: 'CRITICA', label: '🔴 Crítica' },
    { value: 'MEDIA', label: '🟠 Media' },
    { value: 'BAJA', label: '🔵 Baja' },
  ];

  // Columnas Tab 1: Historial y Casos
  const columnsHistorial: ColumnDef<SeguimientoFincaItemDto>[] = [
    {
      header: 'FECHA / ORIGEN',
      accessorKey: 'fechaReporte',
      cell: (r) => (
        <div style={{ minWidth: '105px' }}>
          <div style={{ fontWeight: 800, fontSize: '12.5px' }}>{formatFechaCorta(r.fechaReporte)}</div>
          <div style={{ fontSize: '11px', color: 'var(--t-muted)' }}>{formatHoraCorta(r.fechaReporte)}</div>
          <div style={{ marginTop: '4px', display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
            <span
              style={{
                fontSize: '10px',
                fontWeight: 800,
                padding: '2px 6px',
                borderRadius: '5px',
                background: r.origen === 'MANUAL' ? '#ede9fe' : '#e0f2fe',
                color: r.origen === 'MANUAL' ? '#6d28d9' : '#0369a1',
              }}
            >
              {r.origen === 'MANUAL' ? 'Inspección' : r.controlRutaId ? `Ticket #${r.controlRutaId}` : 'Ruta'}
            </span>
          </div>
        </div>
      ),
    },
    {
      header: 'FINCA / PRODUCTOR',
      accessorKey: 'fincaNombre',
      cell: (r) => (
        <div style={{ minWidth: '155px' }}>
          <div style={{ fontWeight: 800, fontSize: '13px', color: 'var(--t-text)' }}>{r.fincaNombre}</div>
          {r.propietarioNombre && (
            <div style={{ fontSize: '11.5px', color: 'var(--t-muted)' }}>{r.propietarioNombre}</div>
          )}
          <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '3px' }}>
            {r.rutaNombre && (
              <span style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', background: 'var(--t-surface-2, #f1f5f9)', color: 'var(--t-muted)' }}>
                {r.rutaNombre}
              </span>
            )}
            {r.esAcida && (
              <span style={{ fontSize: '10px', fontWeight: 800, padding: '1px 6px', borderRadius: '4px', background: '#fee2e2', color: '#b91c1c' }}>
                ÁCIDA
              </span>
            )}
            {r.litros != null && Number(r.litros) > 0 && (
              <span style={{ fontSize: '10px', fontWeight: 700, color: '#059669' }}>
                {Number(r.litros).toLocaleString()} L
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      header: 'CATEGORÍA / SEVERIDAD',
      accessorKey: 'categoriaNombre',
      cell: (r) => {
        const sev = SEVERIDAD_META[r.severidad] || SEVERIDAD_META.MEDIA;
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start', minWidth: '130px' }}>
            {r.categoriaNombre ? (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '3px 8px',
                  borderRadius: '999px',
                  background: `${r.categoriaColor || '#f59e0b'}1a`,
                  color: r.categoriaColor || '#b45309',
                  border: `1px solid ${r.categoriaColor || '#f59e0b'}44`,
                }}
              >
                {r.categoriaNombre}
              </span>
            ) : (
              <span style={{ fontSize: '11px', color: 'var(--t-muted)', fontStyle: 'italic' }}>Sin clasificar</span>
            )}
            <span
              style={{
                fontSize: '10px',
                fontWeight: 800,
                padding: '2px 7px',
                borderRadius: '5px',
                background: sev.bg,
                color: sev.fg,
              }}
            >
              {sev.label}
            </span>
          </div>
        );
      },
    },
    {
      header: 'OBSERVACIONES & SEGUIMIENTO',
      accessorKey: 'descripcion',
      cell: (r) => (
        <div style={{ maxWidth: '300px', fontSize: '12px', lineHeight: 1.45 }}>
          {r.descripcion ? (
            <div style={{ whiteSpace: 'pre-line', color: 'var(--t-text)', fontWeight: 500 }}>{r.descripcion}</div>
          ) : (
            <span style={{ color: 'var(--t-muted)', fontStyle: 'italic' }}>Sin texto (solo foto / leche ácida)</span>
          )}
          {r.notaSeguimiento && (
            <div style={{ marginTop: '5px', padding: '4px 7px', borderRadius: '6px', background: '#fffbeb', color: '#92400e', fontSize: '11px', borderLeft: '3px solid #f59e0b' }}>
              <strong>Seguimiento:</strong> {r.notaSeguimiento}
            </div>
          )}
          {r.notaResolucion && (
            <div style={{ marginTop: '5px', padding: '4px 7px', borderRadius: '6px', background: '#ecfdf5', color: '#065f46', fontSize: '11px', borderLeft: '3px solid #10b981' }}>
              <strong>Solución:</strong> {r.notaResolucion}
            </div>
          )}
        </div>
      ),
    },
    {
      header: 'FOTOS / EVIDENCIAS',
      accessorKey: 'fotosEvidenciaJson',
      cell: (r) => {
        const evidencias = parseFotosEvidenciaFinca(r.fotosEvidenciaJson);
        const total = evidencias.length + (r.fotoComprobante ? 1 : 0) + (r.fotoResolucion ? 1 : 0);
        if (total === 0) return <span style={{ color: 'var(--t-muted)', fontSize: '12px' }}>—</span>;
        return (
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', maxWidth: '210px' }}>
            {evidencias.map((ev, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setLightbox({ src: ev.imagen, title: `${r.fincaNombre} — ${ev.titulo}` })}
                title={ev.titulo}
                style={{
                  padding: '2px',
                  borderRadius: '7px',
                  border: '1px solid #fde68a',
                  background: '#fffbeb',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  width: '54px',
                }}
              >
                <img src={ev.imagen} alt={ev.titulo} style={{ width: '48px', height: '38px', objectFit: 'cover', borderRadius: '5px' }} />
                <span style={{ fontSize: '9px', fontWeight: 700, color: '#92400e', maxWidth: '48px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {ev.titulo}
                </span>
              </button>
            ))}
            {r.fotoComprobante && (
              <button
                type="button"
                onClick={() => setLightbox({ src: r.fotoComprobante!, title: `Recibo — ${r.fincaNombre} (${formatFechaCorta(r.fechaReporte)})` })}
                title="Ver foto de recibo"
                style={{
                  padding: '2px',
                  borderRadius: '7px',
                  border: '1px solid #bfdbfe',
                  background: '#eff6ff',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  width: '54px',
                }}
              >
                <img src={r.fotoComprobante} alt="Recibo" style={{ width: '48px', height: '38px', objectFit: 'cover', borderRadius: '5px' }} />
                <span style={{ fontSize: '9px', fontWeight: 700, color: '#1d4ed8' }}>Recibo</span>
              </button>
            )}
            {r.fotoResolucion && (
              <button
                type="button"
                onClick={() => setLightbox({ src: r.fotoResolucion!, title: `Solución — ${r.fincaNombre}` })}
                title="Ver foto de solución"
                style={{
                  padding: '2px',
                  borderRadius: '7px',
                  border: '1px solid #a7f3d0',
                  background: '#ecfdf5',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  width: '54px',
                }}
              >
                <img src={r.fotoResolucion} alt="Solución" style={{ width: '48px', height: '38px', objectFit: 'cover', borderRadius: '5px' }} />
                <span style={{ fontSize: '9px', fontWeight: 700, color: '#047857' }}>Solución</span>
              </button>
            )}
          </div>
        );
      },
    },
    {
      header: 'CHOFER',
      accessorKey: 'choferNombre',
      cell: (r) => (
        <div style={{ fontSize: '12px' }}>
          <div style={{ fontWeight: 700 }}>{r.choferNombre || '—'}</div>
          {r.camionPlaca && <div style={{ fontSize: '10.5px', color: 'var(--t-muted)' }}>{r.camionPlaca}</div>}
        </div>
      ),
    },
    {
      header: 'ESTADO',
      accessorKey: 'estado',
      cell: (r) => {
        const meta = ESTADO_META[r.estado] || ESTADO_META.ABIERTO;
        return (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '4px 9px',
              borderRadius: '999px',
              fontSize: '11px',
              fontWeight: 800,
              background: meta.bg,
              color: meta.fg,
              border: `1px solid ${meta.border}`,
              whiteSpace: 'nowrap',
            }}
          >
            <i className={`fa-solid ${meta.icon}`}></i>
            {meta.label}
          </span>
        );
      },
    },
    {
      header: 'ACCIONES',
      accessorKey: 'id',
      cell: (r) => (
        <div style={{ display: 'flex', gap: '5px', flexWrap: 'nowrap' }}>
          {(canEdit || canCreate) && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => abrirGestionarCaso(r)}
              title="Clasificar, dar seguimiento o resolver"
              style={{ padding: '5px 9px', fontSize: '11.5px', whiteSpace: 'nowrap' }}
            >
              <i className="fa-solid fa-clipboard-check"></i> Gestionar
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => enviarWhatsAppPropietario(r)}
            title="Enviar reporte por WhatsApp al propietario"
            style={{ padding: '5px 8px', color: '#16a34a', borderColor: '#bbf7d0' }}
          >
            <i className="fa-brands fa-whatsapp"></i>
          </button>
          {canDelete && r.id > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={async () => {
                const ok = await confirmDeleteOrDeactivate(
                  `¿Eliminar este seguimiento de ${r.fincaNombre}?`,
                  'La observación original de la recolección en ruta no se borra, solo el caso de seguimiento.'
                );
                if (ok) eliminarCasoMutation.mutate(r.id);
              }}
              title="Eliminar caso de seguimiento"
              style={{ padding: '5px 8px', color: '#dc2626', borderColor: '#fecaca' }}
            >
              <i className="fa-solid fa-trash"></i>
            </button>
          )}
        </div>
      ),
    },
  ];

  // Columnas Tab 2: Ranking de Fincas Problemáticas
  const columnsRanking: ColumnDef<RankingFincaProblematicaDto>[] = [
    {
      header: 'FINCA',
      accessorKey: 'fincaNombre',
      cell: (r) => (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontWeight: 800, fontSize: '13px' }}>{r.fincaNombre}</span>
            {r.totalReportes >= 2 && (
              <span style={{ fontSize: '10px', fontWeight: 800, padding: '2px 7px', borderRadius: '999px', background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' }}>
                ⚠️ Reincidente
              </span>
            )}
          </div>
          <div style={{ fontSize: '11.5px', color: 'var(--t-muted)' }}>
            {r.propietarioNombre || 'Sin propietario'} {r.rutaNombre ? `• ${r.rutaNombre}` : ''}
          </div>
        </div>
      ),
    },
    {
      header: 'TOTAL',
      accessorKey: 'totalReportes',
      cell: (r) => <strong style={{ fontSize: '14px' }}>{r.totalReportes}</strong>,
    },
    {
      header: 'ABIERTOS',
      accessorKey: 'abiertos',
      cell: (r) => (
        <span style={{ fontWeight: 800, color: r.abiertos > 0 ? '#dc2626' : 'var(--t-muted)' }}>
          {r.abiertos}
        </span>
      ),
    },
    {
      header: 'EN SEGUIMIENTO',
      accessorKey: 'enSeguimiento',
      cell: (r) => (
        <span style={{ fontWeight: 800, color: r.enSeguimiento > 0 ? '#d97706' : 'var(--t-muted)' }}>
          {r.enSeguimiento}
        </span>
      ),
    },
    {
      header: 'CRÍTICOS ACTIVOS',
      accessorKey: 'criticos',
      cell: (r) =>
        r.criticos > 0 ? (
          <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: 800, background: '#fee2e2', color: '#991b1b' }}>
            🔴 {r.criticos}
          </span>
        ) : (
          <span style={{ color: 'var(--t-muted)' }}>0</span>
        ),
    },
    {
      header: 'LECHE ÁCIDA',
      accessorKey: 'lecheAcidaCount',
      cell: (r) => (
        <span style={{ fontWeight: 700, color: r.lecheAcidaCount > 0 ? '#ea580c' : 'var(--t-muted)' }}>
          {r.lecheAcidaCount}
        </span>
      ),
    },
    {
      header: 'CON FOTOS',
      accessorKey: 'conFotos',
      cell: (r) => (
        <span style={{ fontWeight: 700, color: r.conFotos > 0 ? '#0284c7' : 'var(--t-muted)' }}>
          📷 {r.conFotos}
        </span>
      ),
    },
    {
      header: 'PROBLEMA FRECUENTE',
      accessorKey: 'categoriaFrecuente',
      cell: (r) =>
        r.categoriaFrecuente ? (
          <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--t-text)' }}>{r.categoriaFrecuente}</span>
        ) : (
          <span style={{ color: 'var(--t-muted)', fontSize: '11.5px' }}>Por clasificar</span>
        ),
    },
    {
      header: 'ÚLTIMO REPORTE',
      accessorKey: 'ultimaFecha',
      cell: (r) => <span style={{ fontSize: '12px' }}>{formatFechaCorta(r.ultimaFecha)}</span>,
    },
    {
      header: 'ACCIÓN',
      accessorKey: 'fincaId',
      cell: (r) => (
        <button
          type="button"
          className="btn btn-sm btn-outline"
          onClick={() => {
            setFincaIdFiltro(r.fincaId);
            setTabActiva('HISTORIAL');
          }}
        >
          <i className="fa-solid fa-magnifying-glass"></i> Ver Historial
        </button>
      ),
    },
  ];

  // Fallback light-dismiss en navegadores sin closedby="any"
  const handleDialogBackdropPointerUp = (
    e: React.PointerEvent<HTMLDialogElement>,
    onCloseFn: () => void
  ) => {
    const dlg = e.currentTarget;
    const rect = dlg.getBoundingClientRect();
    const fuera = e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
    if (fuera) onCloseFn();
  };

  return (
    <div style={{ padding: '4px 0 28px' }}>
      <style>{`
        dialog.sf-modal-dialog {
          padding: 0;
          border: 1px solid var(--t-border, #e2e8f0);
          border-radius: 18px;
          background: var(--t-card, #ffffff);
          color: var(--t-text, #0f172a);
          box-shadow: 0 25px 50px -12px rgba(15, 23, 42, 0.45);
          max-width: 780px;
          width: calc(100vw - 32px);
          max-height: 90vh;
          overflow: hidden;
          margin: auto;
        }
        dialog.sf-modal-dialog[open] {
          display: flex;
          flex-direction: column;
        }
        dialog.sf-modal-dialog:modal {
          overscroll-behavior: contain;
        }
        dialog.sf-modal-dialog::backdrop {
          background: rgba(15, 23, 42, 0.68);
          backdrop-filter: blur(4px);
          overflow: hidden;
          overscroll-behavior: contain;
        }
      `}</style>

      {/* Header */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          marginBottom: '18px',
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 900, color: 'var(--t-text)' }}>
            <i className="fa-solid fa-clipboard-list" style={{ color: '#f59e0b', marginRight: '10px' }}></i>
            Observaciones y Seguimiento de Fincas
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--t-muted)' }}>
            Control centralizado de comentarios en ruta, evidencias fotográficas, fincas reincidentes y seguimiento de soluciones.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {(canCreate || canEdit) && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                setCatEditId(null);
                setFormCat({
                  nombre: '',
                  severidadDefault: 'MEDIA',
                  colorHex: '#d97706',
                  orden: categorias.length + 1,
                  activo: true,
                });
                setCatModalAbierto(true);
              }}
            >
              <i className="fa-solid fa-tags"></i> Categorías / Etiquetas ({categoriasActivas.length})
            </button>
          )}
          {canCreate && (
            <button type="button" className="btn btn-primary" onClick={abrirNuevoCaso}>
              <i className="fa-solid fa-plus"></i> Nuevo Reporte / Visita
            </button>
          )}
        </div>
      </div>

      {/* KPIs */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '12px',
          marginBottom: '18px',
        }}
      >
        <div
          className="card"
          style={{ padding: '14px 16px', borderLeft: '4px solid #dc2626', cursor: 'pointer' }}
          onClick={() => {
            setEstadoFiltro(estadoFiltro === 'ABIERTO' ? 'TODOS' : 'ABIERTO');
            setTabActiva('HISTORIAL');
          }}
        >
          <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--t-muted)', textTransform: 'uppercase' }}>
            Casos Pendientes
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginTop: '4px' }}>
            <span style={{ fontSize: '26px', fontWeight: 900, color: '#dc2626' }}>
              {kpis.abiertos + kpis.enSeguimiento}
            </span>
            <span style={{ fontSize: '11.5px', color: 'var(--t-muted)' }}>
              {kpis.abiertos} abiertos • {kpis.enSeguimiento} en seg.
            </span>
          </div>
          {kpis.criticosAbiertos > 0 && (
            <div style={{ marginTop: '4px', fontSize: '11px', fontWeight: 800, color: '#991b1b' }}>
              🔴 {kpis.criticosAbiertos} crítico(s) sin resolver
            </div>
          )}
        </div>

        <div
          className="card"
          style={{ padding: '14px 16px', borderLeft: '4px solid #f59e0b', cursor: 'pointer' }}
          onClick={() => setTabActiva('RANKING')}
        >
          <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--t-muted)', textTransform: 'uppercase' }}>
            Fincas con Reportes
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginTop: '4px' }}>
            <span style={{ fontSize: '26px', fontWeight: 900, color: '#d97706' }}>{kpis.fincasAfectadas}</span>
            <span style={{ fontSize: '11.5px', color: 'var(--t-muted)' }}>finca(s)</span>
          </div>
          <div style={{ marginTop: '4px', fontSize: '11px', fontWeight: 800, color: '#b45309' }}>
            ⚠️ {kpis.fincasReincidentes} reincidente(s) (2+ reportes)
          </div>
        </div>

        <div
          className="card"
          style={{ padding: '14px 16px', borderLeft: '4px solid #10b981', cursor: 'pointer' }}
          onClick={() => {
            setEstadoFiltro(estadoFiltro === 'RESUELTO' ? 'TODOS' : 'RESUELTO');
            setTabActiva('HISTORIAL');
          }}
        >
          <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--t-muted)', textTransform: 'uppercase' }}>
            Total / Resueltos
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginTop: '4px' }}>
            <span style={{ fontSize: '26px', fontWeight: 900, color: '#059669' }}>{kpis.resueltos}</span>
            <span style={{ fontSize: '11.5px', color: 'var(--t-muted)' }}>de {kpis.totalObservaciones} totales</span>
          </div>
          <div style={{ marginTop: '4px', fontSize: '11px', color: 'var(--t-muted)' }}>
            Tasa de cierre:{' '}
            <strong>
              {kpis.totalObservaciones > 0 ? Math.round((kpis.resueltos / kpis.totalObservaciones) * 100) : 0}%
            </strong>
          </div>
        </div>

        <div
          className="card"
          style={{ padding: '14px 16px', borderLeft: '4px solid #0284c7', cursor: 'pointer' }}
          onClick={() => {
            setSoloConFotos((v) => !v);
            setTabActiva('HISTORIAL');
          }}
        >
          <div style={{ fontSize: '11px', fontWeight: 800, color: 'var(--t-muted)', textTransform: 'uppercase' }}>
            Con Evidencia Fotográfica
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginTop: '4px' }}>
            <span style={{ fontSize: '26px', fontWeight: 900, color: '#0284c7' }}>{kpis.conFotos}</span>
            <span style={{ fontSize: '11.5px', color: 'var(--t-muted)' }}>reporte(s)</span>
          </div>
          <div style={{ marginTop: '4px', fontSize: '11px', color: soloConFotos ? '#0284c7' : 'var(--t-muted)', fontWeight: soloConFotos ? 800 : 500 }}>
            {soloConFotos ? '✓ Filtro activo: solo con fotos' : 'Clic para filtrar con fotos'}
          </div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '14px', flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${tabActiva === 'HISTORIAL' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setTabActiva('HISTORIAL')}
        >
          <i className="fa-solid fa-list-check"></i> Historial de Observaciones ({items.length})
        </button>
        <button
          type="button"
          className={`btn ${tabActiva === 'RANKING' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setTabActiva('RANKING')}
        >
          <i className="fa-solid fa-ranking-star"></i> Ranking de Fincas Problemáticas ({rankingFincas.length})
        </button>
      </div>

      {/* Barra de Filtros */}
      <div className="card" style={{ padding: '14px 16px', marginBottom: '16px' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
            gap: '10px',
            alignItems: 'end',
          }}
        >
          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'var(--t-muted)', marginBottom: '4px' }}>
              FINCA
            </label>
            <FincaSelect
              value={fincaIdFiltro || undefined}
              onChange={(val) => setFincaIdFiltro(val || 0)}
              placeholder="Todas las fincas"
              allowClear
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'var(--t-muted)', marginBottom: '4px' }}>
              CATEGORÍA / PROBLEMA
            </label>
            <SearchableSelect
              options={categoriaOptions}
              value={categoriaIdFiltro}
              onChange={(val) => setCategoriaIdFiltro(Number(val || 0))}
              placeholder="Todas las categorías"
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'var(--t-muted)', marginBottom: '4px' }}>
              ESTADO
            </label>
            <SearchableSelect
              options={estadoOptions}
              value={estadoFiltro}
              onChange={(val) => setEstadoFiltro(String(val || 'TODOS'))}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'var(--t-muted)', marginBottom: '4px' }}>
              SEVERIDAD
            </label>
            <SearchableSelect
              options={severidadOptions}
              value={severidadFiltro}
              onChange={(val) => setSeveridadFiltro(String(val || 'TODAS'))}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'var(--t-muted)', marginBottom: '4px' }}>
              DESDE
            </label>
            <input
              type="date"
              className="form-control"
              value={fechaInicio}
              onChange={(e) => setFechaInicio(e.target.value)}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: 'var(--t-muted)', marginBottom: '4px' }}>
              HASTA
            </label>
            <input
              type="date"
              className="form-control"
              value={fechaFin}
              onChange={(e) => setFechaFin(e.target.value)}
            />
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px', flexWrap: 'wrap', gap: '8px' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={soloConFotos}
              onChange={(e) => setSoloConFotos(e.target.checked)}
            />
            📷 Mostrar solo reportes con foto / evidencia
          </label>

          {(fincaIdFiltro > 0 || categoriaIdFiltro > 0 || estadoFiltro !== 'TODOS' || severidadFiltro !== 'TODAS' || fechaInicio || fechaFin || soloConFotos) && (
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => {
                setFincaIdFiltro(0);
                setCategoriaIdFiltro(0);
                setEstadoFiltro('TODOS');
                setSeveridadFiltro('TODAS');
                setFechaInicio('');
                setFechaFin('');
                setSoloConFotos(false);
              }}
            >
              <i className="fa-solid fa-rotate-left"></i> Limpiar filtros
            </button>
          )}
        </div>
      </div>

      {/* Tabla principal */}
      <div className="card" style={{ padding: '14px 16px' }}>
        {tabActiva === 'HISTORIAL' ? (
          <DataTable
            data={items}
            columns={columnsHistorial}
            isLoading={isLoading}
            searchPlaceholder="Buscar por finca, productor, comentario, chofer o categoría..."
            exportFileName="Seguimiento_Observaciones_Fincas"
            emptyMessage="No hay observaciones ni incidencias registradas con los filtros seleccionados."
          />
        ) : (
          <DataTable
            data={rankingFincas}
            columns={columnsRanking}
            isLoading={isLoading}
            searchPlaceholder="Buscar finca o productor en el ranking..."
            exportFileName="Ranking_Fincas_Problematicas"
            emptyMessage="No hay fincas con observaciones registradas en el período."
          />
        )}
      </div>

      {/* MODAL NATIVO <dialog>: GESTIONAR / CREAR SEGUIMIENTO */}
      <dialog
        ref={casoDialogRef}
        className="sf-modal-dialog"
        aria-labelledby={casoTitleId}
        {...({ closedby: 'any' } as any)}
        onClose={() => setCasoModalAbierto(false)}
        onPointerUp={(e) => handleDialogBackdropPointerUp(e, () => setCasoModalAbierto(false))}
      >
        <div
          style={{
            background: '#0f172a',
            color: '#ffffff',
            padding: '16px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>
            <h1 id={casoTitleId} style={{ margin: 0, fontSize: '16px', fontWeight: 900 }}>
              {casoEditando ? `📋 Seguimiento — ${casoEditando.fincaNombre}` : '➕ Nuevo Reporte / Visita a Finca'}
            </h1>
            <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '2px' }}>
              {casoEditando
                ? `${formatFechaCorta(casoEditando.fechaReporte)} • ${casoEditando.choferNombre || 'Supervisión'}${casoEditando.controlRutaId ? ` • Ticket #${casoEditando.controlRutaId}` : ''}`
                : 'Registra una novedad, inspección de tanque o reclamo directamente en la finca'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCasoModalAbierto(false)}
            aria-label="Cerrar modal"
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              border: 'none',
              background: 'rgba(255,255,255,0.14)',
              color: '#ffffff',
              cursor: 'pointer',
              fontSize: '15px',
            }}
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div style={{ padding: '18px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {!casoEditando && (
            <div>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, marginBottom: '5px' }}>
                FINCA *
              </label>
              <FincaSelect
                value={formCaso.fincaId || undefined}
                onChange={(val) => setFormCaso((p) => ({ ...p, fincaId: val || 0 }))}
                placeholder="Selecciona la finca..."
              />
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, marginBottom: '5px' }}>
                CATEGORÍA DEL PROBLEMA
              </label>
              <SearchableSelect
                options={categoriaFormOptions}
                value={formCaso.categoriaId}
                onChange={(val) => {
                  const idNum = Number(val || 0);
                  const cat = categoriasActivas.find((c) => c.id === idNum);
                  setFormCaso((p) => ({
                    ...p,
                    categoriaId: idNum || '',
                    severidad: (cat?.severidadDefault as any) || p.severidad,
                  }));
                }}
                placeholder="Seleccionar categoría..."
                allowClear
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, marginBottom: '5px' }}>
                SEVERIDAD
              </label>
              <div style={{ display: 'flex', gap: '6px' }}>
                {(['BAJA', 'MEDIA', 'CRITICA'] as const).map((s) => {
                  const active = formCaso.severidad === s;
                  const meta = SEVERIDAD_META[s];
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setFormCaso((p) => ({ ...p, severidad: s }))}
                      style={{
                        flex: 1,
                        padding: '8px 6px',
                        borderRadius: '8px',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        border: active ? `2px solid ${meta.fg}` : '1px solid var(--t-border, #cbd5e1)',
                        background: active ? meta.bg : 'transparent',
                        color: active ? meta.fg : 'var(--t-muted)',
                      }}
                    >
                      {meta.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, marginBottom: '5px' }}>
              ESTADO DEL SEGUIMIENTO
            </label>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {(['ABIERTO', 'EN_SEGUIMIENTO', 'RESUELTO'] as const).map((est) => {
                const active = formCaso.estado === est;
                const meta = ESTADO_META[est];
                return (
                  <button
                    key={est}
                    type="button"
                    onClick={() => setFormCaso((p) => ({ ...p, estado: est }))}
                    style={{
                      flex: 1,
                      minWidth: '130px',
                      padding: '9px 10px',
                      borderRadius: '10px',
                      fontSize: '12.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      border: active ? `2px solid ${meta.fg}` : '1px solid var(--t-border, #cbd5e1)',
                      background: active ? meta.bg : 'transparent',
                      color: active ? meta.fg : 'var(--t-muted)',
                    }}
                  >
                    <i className={`fa-solid ${meta.icon}`} style={{ marginRight: '6px' }}></i>
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, marginBottom: '5px' }}>
              DESCRIPCIÓN / OBSERVACIONES DEL HALLAZGO
            </label>
            <textarea
              className="form-control"
              rows={3}
              value={formCaso.descripcion}
              onChange={(e) => setFormCaso((p) => ({ ...p, descripcion: e.target.value }))}
              placeholder="Ej. Tanque con moscas, tapa dañada, leche con sedimento o medidor descalibrado..."
            />
          </div>

          {/* Evidencias del hallazgo */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <label style={{ fontSize: '11.5px', fontWeight: 800 }}>
                📷 FOTOS DEL HALLAZGO ({formCaso.fotosEvidencia.length})
              </label>
              <label className="btn btn-sm btn-outline" style={{ cursor: 'pointer', margin: 0 }}>
                <i className="fa-solid fa-camera"></i> Adjuntar foto
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const b64 = await leerArchivoBase64(f);
                    setFormCaso((p) => ({
                      ...p,
                      fotosEvidencia: [
                        ...p.fotosEvidencia,
                        { titulo: f.name.replace(/\.[^.]+$/, '').slice(0, 35) || `Evidencia #${p.fotosEvidencia.length + 1}`, imagen: b64 },
                      ],
                    }));
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
            {formCaso.fotosEvidencia.length > 0 && (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {formCaso.fotosEvidencia.map((ev, idx) => (
                  <div
                    key={idx}
                    style={{
                      position: 'relative',
                      width: '92px',
                      border: '1px solid var(--t-border, #e2e8f0)',
                      borderRadius: '10px',
                      padding: '4px',
                      background: 'var(--t-surface-2, #f8fafc)',
                    }}
                  >
                    <img
                      src={ev.imagen}
                      alt={ev.titulo}
                      onClick={() => setLightbox({ src: ev.imagen, title: ev.titulo })}
                      style={{ width: '100%', height: '66px', objectFit: 'cover', borderRadius: '6px', cursor: 'pointer' }}
                    />
                    <div style={{ fontSize: '10px', fontWeight: 700, marginTop: '3px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ev.titulo}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setFormCaso((p) => ({
                          ...p,
                          fotosEvidencia: p.fotosEvidencia.filter((_, i) => i !== idx),
                        }))
                      }
                      title="Quitar foto"
                      style={{
                        position: 'absolute',
                        top: '-6px',
                        right: '-6px',
                        width: '20px',
                        height: '20px',
                        borderRadius: '999px',
                        border: 'none',
                        background: '#dc2626',
                        color: '#fff',
                        cursor: 'pointer',
                        fontSize: '10px',
                      }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, marginBottom: '5px' }}>
              📝 NOTA DE SEGUIMIENTO (LLAMADA / VISITA / COMPROMISO DEL PRODUCTOR)
            </label>
            <textarea
              className="form-control"
              rows={2}
              value={formCaso.notaSeguimiento}
              onChange={(e) => setFormCaso((p) => ({ ...p, notaSeguimiento: e.target.value }))}
              placeholder="Ej. Se llamó al productor el lunes, se comprometió a lavar y calibrar el tanque..."
            />
          </div>

          {/* Bloque de solución */}
          <div
            style={{
              padding: '12px',
              borderRadius: '12px',
              background: formCaso.estado === 'RESUELTO' ? 'rgba(16, 185, 129, 0.08)' : 'var(--t-surface-2, #f8fafc)',
              border: `1px solid ${formCaso.estado === 'RESUELTO' ? '#6ee7b7' : 'var(--t-border, #e2e8f0)'}`,
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <label style={{ fontSize: '11.5px', fontWeight: 800, color: '#047857' }}>
              ✅ NOTA Y FOTO DE SOLUCIÓN / CIERRE
            </label>
            <textarea
              className="form-control"
              rows={2}
              value={formCaso.notaResolucion}
              onChange={(e) => setFormCaso((p) => ({ ...p, notaResolucion: e.target.value }))}
              placeholder="Ej. Verificado en campo: tanque limpio, con tapa nueva y regla calibrada."
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <label className="btn btn-sm btn-outline" style={{ cursor: 'pointer', margin: 0 }}>
                <i className="fa-solid fa-upload"></i> {formCaso.fotoResolucion ? 'Cambiar foto de solución' : 'Subir foto de solución'}
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const b64 = await leerArchivoBase64(f);
                    setFormCaso((p) => ({ ...p, fotoResolucion: b64, eliminarFotoResolucion: false }));
                    e.target.value = '';
                  }}
                />
              </label>
              {formCaso.fotoResolucion && (
                <>
                  <img
                    src={formCaso.fotoResolucion}
                    alt="Foto de solución"
                    onClick={() => setLightbox({ src: formCaso.fotoResolucion!, title: 'Foto de Solución' })}
                    style={{ width: '64px', height: '48px', objectFit: 'cover', borderRadius: '8px', border: '1px solid #6ee7b7', cursor: 'pointer' }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    style={{ color: '#dc2626', borderColor: '#fecaca' }}
                    onClick={() => setFormCaso((p) => ({ ...p, fotoResolucion: null, eliminarFotoResolucion: true }))}
                  >
                    <i className="fa-solid fa-trash"></i> Quitar
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid var(--t-border, #e2e8f0)',
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '8px',
          }}
        >
          <button type="button" className="btn btn-outline" onClick={() => setCasoModalAbierto(false)}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={guardarCasoMutation.isPending || (!casoEditando && formCaso.fincaId <= 0)}
            onClick={() => guardarCasoMutation.mutate()}
          >
            {guardarCasoMutation.isPending ? 'Guardando...' : '✅ Guardar Seguimiento'}
          </button>
        </div>
      </dialog>

      {/* MODAL NATIVO <dialog>: CATEGORÍAS / ETIQUETAS RÁPIDAS CONFIGURABLES */}
      <dialog
        ref={catDialogRef}
        className="sf-modal-dialog"
        aria-labelledby={catTitleId}
        {...({ closedby: 'any' } as any)}
        onClose={() => setCatModalAbierto(false)}
        onPointerUp={(e) => handleDialogBackdropPointerUp(e, () => setCatModalAbierto(false))}
      >
        <div
          style={{
            background: '#0f172a',
            color: '#ffffff',
            padding: '16px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>
            <h1 id={catTitleId} style={{ margin: 0, fontSize: '16px', fontWeight: 900 }}>
              🏷️ Categorías y Etiquetas Rápidas de Fincas
            </h1>
            <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '2px' }}>
              Las etiquetas activas se sincronizan automáticamente en la App Móvil (Expo y PWA) para los choferes.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCatModalAbierto(false)}
            aria-label="Cerrar categorías"
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              border: 'none',
              background: 'rgba(255,255,255,0.14)',
              color: '#ffffff',
              cursor: 'pointer',
              fontSize: '15px',
            }}
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div style={{ padding: '18px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Formulario crear/editar categoría */}
          <div
            style={{
              padding: '12px',
              borderRadius: '12px',
              background: 'var(--t-surface-2, #f8fafc)',
              border: '1px solid var(--t-border, #e2e8f0)',
              display: 'grid',
              gridTemplateColumns: '2fr 1fr 70px auto',
              gap: '8px',
              alignItems: 'end',
            }}
          >
            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, marginBottom: '4px' }}>
                NOMBRE DE LA ETIQUETA / CATEGORÍA
              </label>
              <input
                type="text"
                className="form-control"
                value={formCat.nombre}
                onChange={(e) => setFormCat((p) => ({ ...p, nombre: e.target.value }))}
                placeholder="Ej. Tanque sin tapa, Leche aguada..."
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, marginBottom: '4px' }}>
                SEVERIDAD
              </label>
              <SearchableSelect
                options={[
                  { value: 'BAJA', label: 'Baja' },
                  { value: 'MEDIA', label: 'Media' },
                  { value: 'CRITICA', label: 'Crítica' },
                ]}
                value={formCat.severidadDefault}
                onChange={(v) => setFormCat((p) => ({ ...p, severidadDefault: (v || 'MEDIA') as any }))}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, marginBottom: '4px' }}>
                ORDEN
              </label>
              <input
                type="number"
                className="form-control"
                value={formCat.orden}
                onChange={(e) => setFormCat((p) => ({ ...p, orden: Number(e.target.value || 0) }))}
              />
            </div>

            <button
              type="button"
              className="btn btn-primary"
              disabled={!formCat.nombre.trim() || guardarCatMutation.isPending}
              onClick={() => guardarCatMutation.mutate()}
            >
              {catEditId ? 'Actualizar' : '+ Agregar'}
            </button>
          </div>

          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--t-muted)' }}>Color:</span>
            {COLOR_PRESETS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setFormCat((p) => ({ ...p, colorHex: hex }))}
                aria-label={`Color ${hex}`}
                style={{
                  width: '22px',
                  height: '22px',
                  borderRadius: '999px',
                  background: hex,
                  border: formCat.colorHex === hex ? '3px solid #0f172a' : '2px solid transparent',
                  cursor: 'pointer',
                }}
              />
            ))}
          </div>

          {/* Lista de categorías */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {categorias.map((c) => (
              <div
                key={c.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: '1px solid var(--t-border, #e2e8f0)',
                  opacity: c.activo ? 1 : 0.55,
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ width: '12px', height: '12px', borderRadius: '999px', background: c.colorHex || '#f59e0b' }} />
                  <div>
                    <div style={{ fontWeight: 800, fontSize: '13px' }}>{c.nombre}</div>
                    <div style={{ fontSize: '11px', color: 'var(--t-muted)' }}>
                      Severidad: {c.severidadDefault} • Orden: {c.orden} {!c.activo ? '• INACTIVA' : ''}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => {
                      setCatEditId(c.id);
                      setFormCat({
                        nombre: c.nombre,
                        severidadDefault: (c.severidadDefault as any) || 'MEDIA',
                        colorHex: c.colorHex || '#d97706',
                        orden: c.orden,
                        activo: c.activo,
                      });
                    }}
                  >
                    <i className="fa-solid fa-pen"></i>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() =>
                      seguimientoFincasApi
                        .actualizarCategoria(c.id, {
                          nombre: c.nombre,
                          severidadDefault: (c.severidadDefault as any) || 'MEDIA',
                          colorHex: c.colorHex || '#d97706',
                          orden: c.orden,
                          activo: !c.activo,
                        })
                        .then(() => {
                          toast.success(c.activo ? 'Etiqueta desactivada.' : 'Etiqueta reactivada.');
                          queryClient.invalidateQueries({ queryKey: ['seguimiento-fincas-categorias'] });
                        })
                    }
                    title={c.activo ? 'Desactivar' : 'Reactivar'}
                  >
                    <i className={`fa-solid ${c.activo ? 'fa-eye-slash' : 'fa-eye'}`}></i>
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      style={{ color: '#dc2626', borderColor: '#fecaca' }}
                      onClick={() => eliminarCatMutation.mutate(c.id)}
                    >
                      <i className="fa-solid fa-trash"></i>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </dialog>

      {/* Visor Lightbox */}
      {lightbox && (
        <ImagenLightboxModal
          src={lightbox.src}
          title={lightbox.title}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
};
