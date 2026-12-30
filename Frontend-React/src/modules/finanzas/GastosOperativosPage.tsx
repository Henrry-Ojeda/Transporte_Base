import React, { useState, useMemo, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import Swal from 'sweetalert2';
import {
  gastosOperativosApi,
  type GrupoGastoDto,
  type GuardarGrupoGastoDto,
  type GastoOperativoDto,
  type GastoItemDetalleDto,
  type WhatsAppGrupoDisponibleDto,
} from '@/api/gastosOperativos.api';
import * as XLSX from 'xlsx';
import { finanzasApi } from '@/api/finanzas.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import { ImagenLightboxModal } from '@/modules/operaciones/components/ImagenLightboxModal';
import { useAuthStore } from '@/stores/authStore';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import { getHoyLocalYMD, formatFechaLocalYMD } from '@/utils/fechaLocal';

type TabKey = 'gastos' | 'grupos' | 'whatsapp' | 'analisis';

const ESTADO_BADGES: Record<string, { label: string; bg: string; text: string; border: string }> = {
  APROBADO: { label: 'Aprobado', bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200' },
  EXCEDE_LIMITE: { label: 'Excede Límite', bg: 'bg-rose-50', text: 'text-rose-700', border: 'border-rose-300' },
  PENDIENTE_REVISION: { label: 'Pendiente Revisión', bg: 'bg-amber-50', text: 'text-amber-800', border: 'border-amber-300' },
  POSIBLE_DUPLICADO: { label: 'Posible Duplicado', bg: 'bg-purple-50', text: 'text-purple-800', border: 'border-purple-300' },
  RECHAZADO: { label: 'Rechazado', bg: 'bg-slate-100', text: 'text-slate-600', border: 'border-slate-300' },
};

export const GastosOperativosPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { hasPermission, isAdmin } = useAuthStore();
  const { canCreate, canEdit, canDelete } = useModulePermissions('GASTOS');
  const canConfigure = isAdmin() || hasPermission('GASTOS_CONFIGURAR');

  const [tab, setTab] = useState<TabKey>('gastos');
  const [fechaDesde, setFechaDesde] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return formatFechaLocalYMD(d);
  });
  const [fechaHasta, setFechaHasta] = useState(() => getHoyLocalYMD());
  const [filtroGrupoId, setFiltroGrupoId] = useState<string>('');
  const [filtroCategoriaId, setFiltroCategoriaId] = useState<string>('');
  const [filtroEstado, setFiltroEstado] = useState<string>('');
  const [filtroCicloId, setFiltroCicloId] = useState<string>('');
  const [verificarMiembroWa, setVerificarMiembroWa] = useState(false);

  // WhatsApp QR & Conexión state
  const [telefonoInput, setTelefonoInput] = useState('');
  const [qrData, setQrData] = useState<{ qrBase64?: string | null; pairingCode?: string | null; mensaje?: string | null } | null>(null);
  const [esperandoQr, setEsperandoQr] = useState(false);
  const [modalCambiarNumero, setModalCambiarNumero] = useState(false);
  const [nuevoTelefonoInput, setNuevoTelefonoInput] = useState('');

  // Grupos WhatsApp leídos
  const [gruposWaDisponibles, setGruposWaDisponibles] = useState<WhatsAppGrupoDisponibleDto[]>([]);
  const [cargandoGruposWa, setCargandoGruposWa] = useState(false);

  // Modal Grupo
  const [modalGrupoOpen, setModalGrupoOpen] = useState(false);
  const [grupoEditandoId, setGrupoEditandoId] = useState<number | null>(null);
  const [modoLibreGrupo, setModoLibreGrupo] = useState(false);
  const [formGrupo, setFormGrupo] = useState<GuardarGrupoGastoDto>({
    nombre: '',
    whatsAppGroupJid: '',
    whatsAppGroupNombre: '',
    limiteDiarioUSD: 50,
    limiteSemanalUSD: null,
    alertaPorcentaje: 80,
    accionExceso: 'ALERTA_ADMIN',
    exigirFoto: false,
    responderEnGrupo: true,
    incluirEnPyL: false,
    activo: true,
  });

  // Modal Gasto Manual / Editar
  const [modalGastoOpen, setModalGastoOpen] = useState(false);
  const [gastoEditando, setGastoEditando] = useState<GastoOperativoDto | null>(null);
  const [formGasto, setFormGasto] = useState({
    grupoGastoId: 0,
    categoriaId: 0,
    fecha: getHoyLocalYMD(),
    descripcion: '',
    proveedor: '',
    numeroFactura: '',
    montoOriginal: '',
    monedaOriginal: 'USD' as 'USD' | 'BS',
    montoUsdUsuario: '',
    estado: 'APROBADO',
    fotoComprobante: '',
    observacionAdmin: '',
  });

  // Modal Categoría
  const [nuevaCatNombre, setNuevaCatNombre] = useState('');
  const [nuevaCatColor, setNuevaCatColor] = useState('#2563eb');

  // Lightbox foto comprobante y Modal Desglose de Ítems de Factura
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);
  const [gastoItemsModal, setGastoItemsModal] = useState<{ gasto: GastoOperativoDto; items: GastoItemDetalleDto[] } | null>(null);

  const parsearItemsGasto = (json?: string | null): GastoItemDetalleDto[] => {
    if (!json) return [];
    try {
      const parsed = JSON.parse(json);
      if (!Array.isArray(parsed)) return [];
      return parsed.map((it: any) => ({
        cantidad: Number(it.cantidad ?? it.Cantidad ?? 1),
        descripcion: String(it.descripcion ?? it.Descripcion ?? '').trim(),
        precioUnitario: it.precioUnitario ?? it.PrecioUnitario ?? null,
        subtotal: Number(it.subtotal ?? it.Subtotal ?? 0),
        moneda: it.moneda ?? it.Moneda ?? null,
      })).filter((it) => it.descripcion.length > 0);
    } catch {
      return [];
    }
  };

  const exportarItemsExcel = (gasto: GastoOperativoDto, items: GastoItemDetalleDto[]) => {
    const wb = XLSX.utils.book_new();
    const rows = items.map((it, idx) => ({
      '#': idx + 1,
      Cantidad: it.cantidad,
      Producto_Item: it.descripcion,
      Precio_Unitario: it.precioUnitario ?? '',
      Subtotal: it.subtotal,
      Moneda: it.moneda || gasto.monedaOriginal,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Detalle_Factura');
    XLSX.writeFile(wb, `Gasto_${gasto.id}_Items_${String(gasto.fecha || '').split('T')[0]}.xlsx`);
    toast.success('Desglose de factura exportado a Excel.');
  };

  // ===========================================================================
  // QUERIES
  // ===========================================================================
  const { data: estadoWa, refetch: refetchEstadoWa } = useQuery({
    queryKey: ['gastos-wa-estado'],
    queryFn: () => gastosOperativosApi.getEstadoWhatsApp(),
    refetchInterval: esperandoQr ? 3000 : 30000,
  });

  useEffect(() => {
    if (estadoWa?.numeroTelefono && !telefonoInput) {
      setTelefonoInput(estadoWa.numeroTelefono);
    }
    if (estadoWa?.estadoConexion === 'CONECTADO' && esperandoQr) {
      setEsperandoQr(false);
      setQrData(null);
      toast.success('¡WhatsApp conectado correctamente! Ya puedes sincronizar tus grupos.');
      queryClient.invalidateQueries({ queryKey: ['gastos-grupos'] });
    }
  }, [estadoWa?.estadoConexion, estadoWa?.numeroTelefono, esperandoQr, queryClient, telefonoInput]);

  const { data: grupos = [], isLoading: loadingGrupos, refetch: refetchGrupos } = useQuery({
    queryKey: ['gastos-grupos', verificarMiembroWa],
    queryFn: () => gastosOperativosApi.getGrupos(getHoyLocalYMD(), verificarMiembroWa),
    refetchInterval: 30000,
  });

  const { data: categorias = [] } = useQuery({
    queryKey: ['gastos-categorias'],
    queryFn: () => gastosOperativosApi.getCategorias(),
  });

  const { data: ciclos = [] } = useQuery({
    queryKey: ['ciclos-gastos'],
    queryFn: () => finanzasApi.getCiclos(),
    staleTime: 5 * 60 * 1000,
  });

  const { data: gastos = [], isLoading: loadingGastos, refetch: refetchGastos } = useQuery({
    queryKey: ['gastos-lista', fechaDesde, fechaHasta, filtroGrupoId, filtroCategoriaId, filtroEstado, filtroCicloId],
    queryFn: () =>
      gastosOperativosApi.getGastos({
        fechaDesde: fechaDesde || undefined,
        fechaHasta: fechaHasta || undefined,
        grupoGastoId: filtroGrupoId ? Number(filtroGrupoId) : undefined,
        categoriaId: filtroCategoriaId ? Number(filtroCategoriaId) : undefined,
        estado: filtroEstado || undefined,
        cicloId: filtroCicloId ? Number(filtroCicloId) : undefined,
      }),
    refetchInterval: 20000,
  });

  const { data: resumen } = useQuery({
    queryKey: ['gastos-resumen', fechaDesde, fechaHasta, filtroCicloId, filtroGrupoId],
    queryFn: () =>
      gastosOperativosApi.getResumen({
        fechaDesde: fechaDesde || undefined,
        fechaHasta: fechaHasta || undefined,
        cicloId: filtroCicloId ? Number(filtroCicloId) : undefined,
        grupoGastoId: filtroGrupoId ? Number(filtroGrupoId) : undefined,
      }),
    refetchInterval: 20000,
  });

  // ===========================================================================
  // MUTATIONS — WHATSAPP
  // ===========================================================================
  const conectarWaMut = useMutation({
    mutationFn: (tel: string) => gastosOperativosApi.conectarWhatsApp(tel),
    onSuccess: (res) => {
      if (res.estadoConexion === 'CONECTADO') {
        setEsperandoQr(false);
        setQrData(null);
        toast.success(res.mensaje || 'WhatsApp ya está conectado.');
      } else {
        setQrData({ qrBase64: res.qrBase64, pairingCode: res.pairingCode, mensaje: res.mensaje });
        setEsperandoQr(true);
        toast.info(res.mensaje || 'Escanea el código QR con tu WhatsApp.');
      }
      refetchEstadoWa();
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al iniciar conexión WhatsApp'),
  });

  const cambiarNumMut = useMutation({
    mutationFn: (tel: string) => gastosOperativosApi.cambiarNumeroWhatsApp(tel),
    onSuccess: (res) => {
      setModalCambiarNumero(false);
      setTelefonoInput(nuevoTelefonoInput);
      setNuevoTelefonoInput('');
      setQrData({ qrBase64: res.qrBase64, pairingCode: res.pairingCode, mensaje: res.mensaje });
      setEsperandoQr(res.estadoConexion !== 'CONECTADO');
      toast.success('Sesión anterior cerrada sin perder historial. Escanea el QR con el nuevo número.');
      refetchEstadoWa();
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al cambiar número'),
  });

  const desconectarWaMut = useMutation({
    mutationFn: () => gastosOperativosApi.desconectarWhatsApp(),
    onSuccess: (res) => {
      setEsperandoQr(false);
      setQrData(null);
      setGruposWaDisponibles([]);
      toast.success(res.message);
      refetchEstadoWa();
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al desconectar'),
  });

  const handleSincronizarGruposWa = async () => {
    setCargandoGruposWa(true);
    try {
      const lista = await gastosOperativosApi.getGruposDisponiblesWhatsApp();
      setGruposWaDisponibles(lista);
      setVerificarMiembroWa(true);
      await refetchGrupos();
      toast.success(`Se encontraron ${lista.length} grupo(s) en tu WhatsApp conectado.`);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'No se pudieron leer los grupos de WhatsApp.');
    } finally {
      setCargandoGruposWa(false);
    }
  };

  // ===========================================================================
  // MUTATIONS — GRUPOS, CATEGORÍAS Y GASTOS
  // ===========================================================================
  const guardarGrupoMut = useMutation({
    mutationFn: () => {
      const payload: GuardarGrupoGastoDto = modoLibreGrupo
        ? {
            ...formGrupo,
            limiteDiarioUSD: 0,
            limiteSemanalUSD: null,
            accionExceso: 'ALERTA_ADMIN',
          }
        : formGrupo;
      return grupoEditandoId
        ? gastosOperativosApi.actualizarGrupo(grupoEditandoId, payload)
        : gastosOperativosApi.crearGrupo(payload);
    },
    onSuccess: (res) => {
      toast.success(res.message || 'Grupo guardado.');
      setModalGrupoOpen(false);
      queryClient.invalidateQueries({ queryKey: ['gastos-grupos'] });
      queryClient.invalidateQueries({ queryKey: ['gastos-resumen'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al guardar grupo'),
  });

  const eliminarGrupoMut = useMutation({
    mutationFn: (id: number) => gastosOperativosApi.eliminarGrupo(id),
    onSuccess: (res) => {
      toast.success(res.message);
      queryClient.invalidateQueries({ queryKey: ['gastos-grupos'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al eliminar grupo'),
  });

  const guardarGastoMut = useMutation({
    mutationFn: () => {
      const payload = {
        grupoGastoId: Number(formGasto.grupoGastoId),
        categoriaId: formGasto.categoriaId > 0 ? Number(formGasto.categoriaId) : null,
        fecha: formGasto.fecha,
        descripcion: formGasto.descripcion.trim(),
        proveedor: formGasto.proveedor.trim() || null,
        numeroFactura: formGasto.numeroFactura.trim() || null,
        montoOriginal: Number(formGasto.montoOriginal || 0),
        monedaOriginal: formGasto.monedaOriginal,
        montoUsdUsuario: formGasto.montoUsdUsuario ? Number(formGasto.montoUsdUsuario) : null,
        fotoComprobante: formGasto.fotoComprobante || null,
        estado: formGasto.estado,
        observacionAdmin: formGasto.observacionAdmin.trim() || null,
      };
      return gastoEditando
        ? gastosOperativosApi.editarGasto(gastoEditando.id, payload)
        : gastosOperativosApi.crearGastoManual(payload);
    },
    onSuccess: (res: any) => {
      toast.success(res.message || 'Gasto guardado.');
      setModalGastoOpen(false);
      queryClient.invalidateQueries({ queryKey: ['gastos-lista'] });
      queryClient.invalidateQueries({ queryKey: ['gastos-grupos'] });
      queryClient.invalidateQueries({ queryKey: ['gastos-resumen'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al guardar gasto'),
  });

  const cambiarEstadoMut = useMutation({
    mutationFn: ({ id, estado, obs }: { id: number; estado: string; obs?: string }) =>
      gastosOperativosApi.cambiarEstadoGasto(id, estado, obs),
    onSuccess: (res) => {
      toast.success(res.message);
      queryClient.invalidateQueries({ queryKey: ['gastos-lista'] });
      queryClient.invalidateQueries({ queryKey: ['gastos-grupos'] });
      queryClient.invalidateQueries({ queryKey: ['gastos-resumen'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al actualizar estado'),
  });

  const eliminarGastoMut = useMutation({
    mutationFn: (id: number) => gastosOperativosApi.eliminarGasto(id),
    onSuccess: (res) => {
      toast.success(res.message);
      queryClient.invalidateQueries({ queryKey: ['gastos-lista'] });
      queryClient.invalidateQueries({ queryKey: ['gastos-grupos'] });
      queryClient.invalidateQueries({ queryKey: ['gastos-resumen'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al eliminar gasto'),
  });

  const crearCategoriaMut = useMutation({
    mutationFn: () => gastosOperativosApi.crearCategoria({ nombre: nuevaCatNombre.trim(), color: nuevaCatColor }),
    onSuccess: () => {
      toast.success('Categoría creada.');
      setNuevaCatNombre('');
      queryClient.invalidateQueries({ queryKey: ['gastos-categorias'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al crear categoría'),
  });

  // ===========================================================================
  // HANDLERS
  // ===========================================================================
  const abrirNuevoGrupo = async () => {
    setGrupoEditandoId(null);
    setModoLibreGrupo(false);
    setFormGrupo({
      nombre: '',
      whatsAppGroupJid: '',
      whatsAppGroupNombre: '',
      limiteDiarioUSD: 50,
      limiteSemanalUSD: null,
      alertaPorcentaje: 80,
      accionExceso: 'ALERTA_ADMIN',
      exigirFoto: false,
      responderEnGrupo: true,
      incluirEnPyL: false,
      activo: true,
    });
    setModalGrupoOpen(true);
    if (estadoWa?.estadoConexion === 'CONECTADO' && gruposWaDisponibles.length === 0) {
      handleSincronizarGruposWa();
    }
  };

  const abrirEditarGrupo = (g: GrupoGastoDto) => {
    setGrupoEditandoId(g.id);
    setModoLibreGrupo(Number(g.limiteDiarioUSD || 0) <= 0);
    setFormGrupo({
      nombre: g.nombre,
      whatsAppGroupJid: g.whatsAppGroupJid || '',
      whatsAppGroupNombre: g.whatsAppGroupNombre || '',
      limiteDiarioUSD: g.limiteDiarioUSD,
      limiteSemanalUSD: g.limiteSemanalUSD ?? null,
      alertaPorcentaje: g.alertaPorcentaje || 80,
      accionExceso: g.accionExceso || 'ALERTA_ADMIN',
      exigirFoto: g.exigirFoto,
      responderEnGrupo: g.responderEnGrupo,
      incluirEnPyL: g.incluirEnPyL,
      activo: g.activo,
    });
    setModalGrupoOpen(true);
  };

  const abrirNuevoGasto = () => {
    setGastoEditando(null);
    setFormGasto({
      grupoGastoId: grupos[0]?.id || 0,
      categoriaId: categorias[0]?.id || 0,
      fecha: getHoyLocalYMD(),
      descripcion: '',
      proveedor: '',
      numeroFactura: '',
      montoOriginal: '',
      monedaOriginal: 'USD',
      montoUsdUsuario: '',
      estado: 'APROBADO',
      fotoComprobante: '',
      observacionAdmin: '',
    });
    setModalGastoOpen(true);
  };

  const abrirEditarGasto = (g: GastoOperativoDto) => {
    setGastoEditando(g);
    setFormGasto({
      grupoGastoId: g.grupoGastoId,
      categoriaId: g.categoriaId || 0,
      fecha: String(g.fecha || '').split('T')[0],
      descripcion: g.descripcion,
      proveedor: g.proveedor || '',
      numeroFactura: g.numeroFactura || '',
      montoOriginal: String(g.montoOriginal || ''),
      monedaOriginal: g.monedaOriginal === 'BS' ? 'BS' : 'USD',
      montoUsdUsuario: g.monedaOriginal === 'BS' ? String(g.montoUSD || '') : '',
      estado: g.estado,
      fotoComprobante: g.fotoComprobante || '',
      observacionAdmin: g.observacionAdmin || '',
    });
    setModalGastoOpen(true);
  };

  const handleArchivoFoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      toast.error('La imagen supera 3 MB. Selecciona una foto más liviana.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setFormGasto((prev) => ({ ...prev, fotoComprobante: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const confirmarEliminarGasto = async (g: GastoOperativoDto) => {
    const res = await Swal.fire({
      title: `¿Eliminar Gasto #${g.id}?`,
      text: `${g.descripcion} ($${Number(g.montoUSD).toFixed(2)})`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#dc2626',
      confirmButtonText: 'Sí, eliminar',
      cancelButtonText: 'Cancelar',
    });
    if (res.isConfirmed) eliminarGastoMut.mutate(g.id);
  };

  const confirmarEliminarGrupo = async (g: GrupoGastoDto) => {
    const res = await Swal.fire({
      title: `¿Eliminar / desactivar "${g.nombre}"?`,
      text: 'Si el grupo ya tiene gastos registrados, se desactivará conservando el historial.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#dc2626',
      confirmButtonText: 'Sí, continuar',
      cancelButtonText: 'Cancelar',
    });
    if (res.isConfirmed) eliminarGrupoMut.mutate(g.id);
  };

  // ===========================================================================
  // OPCIONES SELECTORES (REGLA MAESTRA #3: <SearchableSelect />)
  // ===========================================================================
  const opcionesGruposFiltro = useMemo(
    () => [
      { value: '', label: 'Todos los grupos' },
      ...grupos.map((g) => ({ value: String(g.id), label: g.nombre })),
    ],
    [grupos]
  );

  const opcionesCategoriasFiltro = useMemo(
    () => [
      { value: '', label: 'Todas las categorías' },
      ...categorias.map((c) => ({ value: String(c.id), label: c.nombre })),
    ],
    [categorias]
  );

  const opcionesCiclosFiltro = useMemo(
    () => [
      { value: '', label: 'Todas las semanas' },
      ...ciclos.map((c: any) => ({
        value: String(c.id),
        label: `${c.codigo || `Semana #${c.id}`} (${String(c.fechaInicio || '').split('T')[0]} al ${String(c.fechaFin || '').split('T')[0]})`,
      })),
    ],
    [ciclos]
  );

  const opcionesGruposWa = useMemo(() => {
    const base = gruposWaDisponibles.map((g) => ({
      value: g.jid,
      label: `${g.nombre} (${g.participantesCount} miembros)${g.yaVinculado ? ' • Ya vinculado' : ''}`,
    }));
    if (formGrupo.whatsAppGroupJid && !base.some((x) => x.value === formGrupo.whatsAppGroupJid)) {
      base.unshift({
        value: formGrupo.whatsAppGroupJid,
        label: `${formGrupo.whatsAppGroupNombre || formGrupo.whatsAppGroupJid} (actual)`,
      });
    }
    return [{ value: '', label: '-- Sin grupo de WhatsApp (solo carga manual) --' }, ...base];
  }, [gruposWaDisponibles, formGrupo.whatsAppGroupJid, formGrupo.whatsAppGroupNombre]);

  // ===========================================================================
  // COLUMNAS DATATABLES (REGLA MAESTRA #2: <DataTable />)
  // ===========================================================================
  const columnasGastos: ColumnDef<GastoOperativoDto>[] = useMemo(
    () => [
      {
        header: 'ID / Fecha',
        accessorKey: 'fecha',
        sortable: true,
        cell: (row) => (
          <div className="text-xs">
            <div className="font-extrabold text-slate-900 dark:text-slate-100">#{row.id}</div>
            <div className="text-[11px] text-slate-500 font-mono">{String(row.fecha || '').split('T')[0]}</div>
          </div>
        ),
      },
      {
        header: 'Grupo / Categoría',
        accessorKey: 'grupoNombre',
        sortable: true,
        cell: (row) => (
          <div className="space-y-1">
            <div className="text-xs font-extrabold text-slate-800 dark:text-slate-100">{row.grupoNombre}</div>
            {row.categoriaNombre && (
              <span
                className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full text-white"
                style={{ backgroundColor: row.categoriaColor || '#64748b' }}
              >
                {row.categoriaNombre}
              </span>
            )}
          </div>
        ),
      },
      {
        header: 'Descripción / Proveedor',
        accessorKey: 'descripcion',
        cell: (row) => {
          const items = parsearItemsGasto(row.itemsJson);
          return (
            <div className="max-w-[280px]">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100 line-clamp-2">{row.descripcion}</div>
              {(row.proveedor || row.numeroFactura) && (
                <div className="text-[10.5px] text-slate-500 mt-0.5">
                  {row.proveedor ? row.proveedor : ''}
                  {row.proveedor && row.numeroFactura ? ' • ' : ''}
                  {row.numeroFactura ? `Fac: ${row.numeroFactura}` : ''}
                </div>
              )}
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={() => setGastoItemsModal({ gasto: row, items })}
                  className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30 cursor-pointer"
                >
                  <i className="fa-solid fa-list-ul text-[9.5px]"></i>
                  Ver {items.length} ítem{items.length === 1 ? '' : 's'} de factura
                </button>
              )}
              {row.observacionAdmin && (
                <div className="text-[10.5px] text-amber-700 dark:text-amber-400 font-semibold mt-0.5">{row.observacionAdmin}</div>
              )}
            </div>
          );
        },
      },
      {
        header: 'Reportado Por',
        accessorKey: 'reportadoPorNombre',
        cell: (row) => (
          <div className="text-xs">
            <div className="font-bold text-slate-800 dark:text-slate-100">{row.reportadoPorNombre || 'Web'}</div>
            <div className="flex items-center gap-1 mt-0.5">
              <span
                className={`text-[9.5px] font-extrabold px-1.5 py-0.5 rounded border ${
                  row.origen.startsWith('WHATSAPP')
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-sky-50 text-sky-700 border-sky-200'
                }`}
              >
                {row.origen === 'WHATSAPP_FOTO'
                  ? 'WA Foto'
                  : row.origen === 'WHATSAPP_TEXTO'
                  ? 'WA Texto'
                  : 'Web'}
              </span>
              {row.reportadoPorTelefono && (
                <span className="text-[10px] text-slate-400 font-mono">{row.reportadoPorTelefono}</span>
              )}
            </div>
          </div>
        ),
      },
      {
        header: 'Monto USD / Bs',
        accessorKey: 'montoUSD',
        sortable: true,
        className: 'text-right',
        cell: (row) => (
          <div className="text-right whitespace-nowrap">
            <div className="font-black text-sm text-slate-900 dark:text-white font-mono">
              ${Number(row.montoUSD || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div className="text-[10.5px] text-slate-500 font-mono">
              Bs. {Number(row.montoBs || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          </div>
        ),
      },
      {
        header: 'Recibo',
        className: 'text-center',
        cell: (row) =>
          row.fotoComprobante ? (
            <button
              type="button"
              onClick={() => setLightbox({ src: row.fotoComprobante!, title: `Comprobante Gasto #${row.id} — ${row.grupoNombre}` })}
              className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 text-xs font-bold cursor-pointer"
              title="Ver foto del comprobante"
            >
              <i className="fa-solid fa-image"></i>
            </button>
          ) : (
            <span className="text-[11px] text-slate-400">—</span>
          ),
      },
      {
        header: 'Estado',
        accessorKey: 'estado',
        sortable: true,
        className: 'text-center',
        cell: (row) => {
          const st = ESTADO_BADGES[row.estado] || {
            label: row.estado,
            bg: 'bg-slate-100',
            text: 'text-slate-700',
            border: 'border-slate-300',
          };
          return (
            <div className="flex flex-col items-center gap-0.5">
              <span className={`text-[10.5px] font-extrabold px-2 py-0.5 rounded-full border ${st.bg} ${st.text} ${st.border} whitespace-nowrap`}>
                {st.label}
              </span>
              {row.confianzaIA != null && (
                <span className="text-[9.5px] text-slate-400 font-mono">IA {Math.round(Number(row.confianzaIA) * 100)}%</span>
              )}
            </div>
          );
        },
      },
      {
        header: 'Acciones',
        className: 'text-center',
        cell: (row) => (
          <div className="flex items-center justify-center gap-1">
            {canEdit && row.estado !== 'APROBADO' && (
              <button
                type="button"
                onClick={() => cambiarEstadoMut.mutate({ id: row.id, estado: 'APROBADO' })}
                className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 flex items-center justify-center cursor-pointer"
                title="Aprobar gasto"
              >
                <i className="fa-solid fa-check text-xs"></i>
              </button>
            )}
            {canEdit && row.estado !== 'RECHAZADO' && (
              <button
                type="button"
                onClick={() => cambiarEstadoMut.mutate({ id: row.id, estado: 'RECHAZADO' })}
                className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 border border-slate-300 hover:bg-slate-200 flex items-center justify-center cursor-pointer"
                title="Rechazar / descartar gasto"
              >
                <i className="fa-solid fa-ban text-xs"></i>
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={() => abrirEditarGasto(row)}
                className="w-7 h-7 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 flex items-center justify-center cursor-pointer"
                title="Editar gasto"
              >
                <i className="fa-solid fa-pen text-xs"></i>
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => confirmarEliminarGasto(row)}
                className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 hover:bg-rose-100 flex items-center justify-center cursor-pointer"
                title="Eliminar gasto"
              >
                <i className="fa-solid fa-trash-can text-xs"></i>
              </button>
            )}
          </div>
        ),
      },
    ],
    [canEdit, canDelete]
  );

  const columnasGrupos: ColumnDef<GrupoGastoDto>[] = useMemo(
    () => [
      {
        header: 'Grupo / Centro de Costo',
        accessorKey: 'nombre',
        sortable: true,
        cell: (row) => (
          <div>
            <div className="font-extrabold text-xs text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <span>{row.nombre}</span>
              {!row.activo && (
                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 font-bold">INACTIVO</span>
              )}
            </div>
            {row.whatsAppGroupJid ? (
              <div className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1 mt-0.5 flex-wrap">
                <i className="fa-brands fa-whatsapp"></i>
                <span>{row.whatsAppGroupNombre || row.whatsAppGroupJid}</span>
                {row.miembroEnWhatsApp === false && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 font-extrabold">
                    ⚠️ Falta agregar el número actual a este grupo
                  </span>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-slate-400 italic">Sin grupo de WhatsApp vinculado</div>
            )}
          </div>
        ),
      },
      {
        header: 'Consumo Hoy vs Límite Diario',
        accessorKey: 'gastoHoyUSD',
        sortable: true,
        cell: (row) => {
          const esLibre = Number(row.limiteDiarioUSD || 0) <= 0;
          if (esLibre) {
            return (
              <div className="min-w-[180px] flex items-center justify-between gap-2">
                <span className="text-xs font-black font-mono text-emerald-700 dark:text-emerald-400">
                  ${Number(row.gastoHoyUSD || 0).toFixed(2)}
                </span>
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30 whitespace-nowrap">
                  ∞ LIBRE (Sin límite)
                </span>
              </div>
            );
          }
          const pct = Math.min(100, Number(row.porcentajeHoy || 0));
          const excede = row.limiteDiarioUSD > 0 && row.gastoHoyUSD > row.limiteDiarioUSD;
          const alerta = !excede && row.limiteDiarioUSD > 0 && row.porcentajeHoy >= (row.alertaPorcentaje || 80);
          return (
            <div className="min-w-[180px]">
              <div className="flex justify-between text-xs font-bold mb-1">
                <span className={excede ? 'text-rose-600' : alerta ? 'text-amber-600' : 'text-emerald-700'}>
                  ${Number(row.gastoHoyUSD || 0).toFixed(2)}
                </span>
                <span className="text-slate-500">
                  / ${Number(row.limiteDiarioUSD).toFixed(2)} ({row.porcentajeHoy}%)
                </span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    excede ? 'bg-rose-500' : alerta ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        },
      },
      {
        header: 'Acum. Semana',
        accessorKey: 'gastoSemanaUSD',
        className: 'text-right',
        cell: (row) => (
          <div className="text-right text-xs font-mono">
            <div className="font-extrabold text-slate-800 dark:text-slate-100">${Number(row.gastoSemanaUSD || 0).toFixed(2)}</div>
            {row.limiteSemanalUSD != null && row.limiteSemanalUSD > 0 && (
              <div className="text-[10px] text-slate-500">Tope: ${Number(row.limiteSemanalUSD).toFixed(2)}</div>
            )}
          </div>
        ),
      },
      {
        header: 'Reglas del Bot',
        cell: (row) => (
          <div className="flex flex-wrap gap-1 text-[10px] font-bold">
            <span className={`px-1.5 py-0.5 rounded border ${row.exigirFoto ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-sky-50 text-sky-700 border-sky-200'}`}>
              {row.exigirFoto ? 'Foto Obligatoria' : 'Foto Opcional'}
            </span>
            {Number(row.limiteDiarioUSD || 0) <= 0 ? (
              <span className="px-1.5 py-0.5 rounded border bg-teal-50 text-teal-700 border-teal-200">
                ∞ Libre
              </span>
            ) : (
              <span className={`px-1.5 py-0.5 rounded border ${row.accionExceso === 'PENDIENTE_APROBACION' ? 'bg-purple-50 text-purple-700 border-purple-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
                {row.accionExceso === 'PENDIENTE_APROBACION' ? 'Retener exceso' : 'Alerta Admin'}
              </span>
            )}
            {row.responderEnGrupo && (
              <span className="px-1.5 py-0.5 rounded border bg-emerald-50 text-emerald-700 border-emerald-200">
                Bot Responde
              </span>
            )}
            {row.incluirEnPyL && (
              <span className="px-1.5 py-0.5 rounded border bg-indigo-50 text-indigo-700 border-indigo-200">
                P&amp;L
              </span>
            )}
          </div>
        ),
      },
      {
        header: 'Acciones',
        className: 'text-center',
        cell: (row) =>
          canConfigure ? (
            <div className="flex items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => abrirEditarGrupo(row)}
                className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 text-xs font-bold cursor-pointer"
              >
                <i className="fa-solid fa-pen mr-1"></i> Editar
              </button>
              <button
                type="button"
                onClick={() => confirmarEliminarGrupo(row)}
                className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 hover:bg-rose-100 flex items-center justify-center cursor-pointer"
                title="Eliminar o desactivar grupo"
              >
                <i className="fa-solid fa-trash-can text-xs"></i>
              </button>
            </div>
          ) : (
            <span className="text-[11px] text-slate-400">Solo lectura</span>
          ),
      },
    ],
    [canConfigure]
  );

  const columnasSerieDiaria: ColumnDef<{ fecha: string; totalUSD: number; cantidad: number }>[] = useMemo(
    () => [
      {
        header: 'Fecha',
        accessorKey: 'fecha',
        sortable: true,
        width: '34%',
        cell: (r) => (
          <span className="inline-flex items-center gap-2 font-mono font-bold text-slate-800 dark:text-slate-100">
            <i className="fa-regular fa-calendar text-slate-400 text-xs"></i>
            {r.fecha}
          </span>
        ),
      },
      {
        header: 'Cantidad de Gastos',
        accessorKey: 'cantidad',
        sortable: true,
        width: '33%',
        className: 'text-center',
        cell: (r) => (
          <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 font-mono">
            {r.cantidad} {r.cantidad === 1 ? 'gasto' : 'gastos'}
          </span>
        ),
      },
      {
        header: 'Total Diario (USD)',
        accessorKey: 'totalUSD',
        sortable: true,
        width: '33%',
        className: 'text-right',
        cell: (r) => (
          <span className="font-mono font-extrabold text-sm text-emerald-700 dark:text-emerald-400">
            ${Number(r.totalUSD || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        ),
      },
    ],
    []
  );

  const waConectado = estadoWa?.estadoConexion === 'CONECTADO';
  const totalPendientesAlertas =
    (resumen?.cantidadPendientes || 0) + (resumen?.cantidadExcedidos || 0) + (resumen?.cantidadDuplicados || 0);

  return (
    <div className="space-y-5">
      {/* CABECERA EJECUTIVA (LUZ / OSCURO 1:1 CON TRAZALAC) */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 p-5 bg-white rounded-2xl border border-slate-200 shadow-xs">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2.5 m-0">
              <span className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-center text-lg shadow-2xs">
                <i className="fa-brands fa-whatsapp"></i>
              </span>
              Control de Gastos por Grupos de WhatsApp
            </h1>
            <button
              type="button"
              onClick={() => setTab('whatsapp')}
              className={`px-3 py-1 rounded-full text-[11px] font-extrabold border flex items-center gap-1.5 cursor-pointer transition-colors ${
                waConectado
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                  : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${waConectado ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
              {waConectado
                ? `WhatsApp Conectado (${estadoWa?.numeroTelefono || estadoWa?.instanceName})`
                : 'WhatsApp Desconectado — Configurar'}
            </button>
          </div>
          <p className="text-xs text-slate-500 mt-1.5 mb-0">
            Registro automático de compras por texto y foto OCR con límites diarios por grupo, protección anti-duplicados y análisis en vivo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canCreate && (
            <button
              type="button"
              onClick={abrirNuevoGasto}
              className="px-4 py-2 rounded-xl text-xs font-extrabold text-white shadow-xs hover:brightness-105 flex items-center gap-1.5 cursor-pointer transition-all"
              style={{ background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)' }}
            >
              <i className="fa-solid fa-plus"></i> Registrar Gasto
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              refetchGastos();
              refetchGrupos();
              refetchEstadoWa();
            }}
            className="btn-outline px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <i className="fa-solid fa-rotate"></i> Actualizar
          </button>
        </div>
      </div>

      {/* 4 KPIS PRINCIPALES CON ACENTO SUPERIOR Y ALTO CONTRASTE (LUZ & OSCURO) */}
      <div className="tzl-kpi-focus grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-emerald-500 to-teal-400" />
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wide">Gasto Acumulado Hoy</span>
            <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center text-xs">
              <i className="fa-solid fa-dollar-sign"></i>
            </span>
          </div>
          <div className="text-2xl font-black text-emerald-700 dark:text-emerald-400 mt-1.5 font-mono">
            ${Number(resumen?.totalHoyUSD || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Solo gastos válidos (excluye rechazados/duplicados)</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-blue-600 to-sky-400" />
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wide">Total del Período</span>
            <span className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center text-xs">
              <i className="fa-solid fa-wallet"></i>
            </span>
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1.5 font-mono">
            ${Number(resumen?.totalPeriodoUSD || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 font-mono">
            Bs. {Number(resumen?.totalPeriodoBs || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ({resumen?.cantidadGastos || 0} reg.)
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-rose-500 to-amber-400" />
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wide">Alertas / Por Revisar</span>
            <span className="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center text-xs">
              <i className="fa-solid fa-triangle-exclamation"></i>
            </span>
          </div>
          <div className={`text-2xl font-black mt-1.5 font-mono ${totalPendientesAlertas > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-100'}`}>
            {totalPendientesAlertas}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {resumen?.cantidadExcedidos || 0} excedidos • {resumen?.cantidadPendientes || 0} revisión • {resumen?.cantidadDuplicados || 0} duplicados
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-indigo-600 to-violet-400" />
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold text-slate-500 uppercase tracking-wide">Grupos Vinculados</span>
            <span className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-xs">
              <i className="fa-solid fa-layer-group"></i>
            </span>
          </div>
          <div className="text-2xl font-black text-indigo-700 dark:text-indigo-400 mt-1.5 font-mono">
            {grupos.filter((g) => g.activo).length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {grupos.filter((g) => g.activo && g.whatsAppGroupJid).length} escuchando WhatsApp en vivo
          </div>
        </div>
      </div>

      {/* BARRA DE PESTAÑAS ESTILO ADMINISTRACIÓN GENERAL (LUZ & OSCURO) */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2.5">
        {[
          { key: 'gastos' as TabKey, label: `Bandeja de Gastos (${gastos.length})`, icon: 'fa-solid fa-receipt' },
          { key: 'grupos' as TabKey, label: `Grupos y Límites (${grupos.length})`, icon: 'fa-solid fa-layer-group' },
          { key: 'whatsapp' as TabKey, label: 'Conexión WhatsApp', icon: 'fa-brands fa-whatsapp' },
          { key: 'analisis' as TabKey, label: 'Análisis y Reportes', icon: 'fa-solid fa-chart-column' },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
              tab === item.key
                ? 'bg-emerald-600 text-white shadow-sm border border-emerald-600'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <i className={item.icon}></i>
            {item.label}
          </button>
        ))}
      </div>

      {/* =====================================================================
          PESTAÑA 1: BANDEJA DE GASTOS
      ====================================================================== */}
      {tab === 'gastos' && (
        <div className="tzl-tab-crossfade space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Desde</label>
                <input
                  type="date"
                  value={fechaDesde}
                  onChange={(e) => setFechaDesde(e.target.value)}
                  className="form-input w-full h-9 rounded-lg border border-slate-300 px-2.5 font-bold text-slate-800 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Hasta</label>
                <input
                  type="date"
                  value={fechaHasta}
                  onChange={(e) => setFechaHasta(e.target.value)}
                  className="form-input w-full h-9 rounded-lg border border-slate-300 px-2.5 font-bold text-slate-800 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Grupo</label>
                <SearchableSelect
                  value={filtroGrupoId}
                  onChange={(val) => setFiltroGrupoId(String(val || ''))}
                  options={opcionesGruposFiltro}
                  placeholder="Todos los grupos"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Categoría</label>
                <SearchableSelect
                  value={filtroCategoriaId}
                  onChange={(val) => setFiltroCategoriaId(String(val || ''))}
                  options={opcionesCategoriasFiltro}
                  placeholder="Todas las categorías"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Estado</label>
                <SearchableSelect
                  value={filtroEstado}
                  onChange={(val) => setFiltroEstado(String(val || ''))}
                  options={[
                    { value: '', label: 'Todos los estados' },
                    { value: 'APROBADO', label: '✅ Aprobado' },
                    { value: 'EXCEDE_LIMITE', label: '🚨 Excede Límite' },
                    { value: 'PENDIENTE_REVISION', label: '🔍 Pendiente Revisión' },
                    { value: 'POSIBLE_DUPLICADO', label: '⚠️ Posible Duplicado' },
                    { value: 'RECHAZADO', label: '🚫 Rechazado' },
                  ]}
                  placeholder="Todos los estados"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">Semana</label>
                <SearchableSelect
                  value={filtroCicloId}
                  onChange={(val) => setFiltroCicloId(String(val || ''))}
                  options={opcionesCiclosFiltro}
                  placeholder="Todas las semanas"
                />
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden p-3">
            <DataTable
              data={gastos}
              columns={columnasGastos}
              isLoading={loadingGastos}
              searchPlaceholder="Buscar por descripción, proveedor, persona, grupo o factura..."
              exportFileName={`Gastos_Operativos_${fechaDesde}_al_${fechaHasta}`}
              pageSizeDefault={25}
            />
          </div>
        </div>
      )}

      {/* =====================================================================
          PESTAÑA 2: GRUPOS Y LÍMITES DIARIOS
      ====================================================================== */}
      {tab === 'grupos' && (
        <div className="tzl-tab-crossfade space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
            <div className="text-xs text-slate-600">
              Vincula cada grupo de WhatsApp con su <strong>Límite Diario USD</strong>. Solo los grupos aquí vinculados son escuchados por TrazaLac.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canConfigure && (
                <>
                  <button
                    type="button"
                    disabled={cargandoGruposWa || !waConectado}
                    onClick={handleSincronizarGruposWa}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                    title={!waConectado ? 'Primero conecta WhatsApp en la pestaña Conexión WhatsApp' : 'Leer grupos reales del teléfono conectado'}
                  >
                    <i className={`fa-solid fa-rotate ${cargandoGruposWa ? 'fa-spin' : ''}`}></i>
                    Leer Grupos de WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={abrirNuevoGrupo}
                    className="px-4 py-2 rounded-xl text-xs font-extrabold text-white shadow-xs flex items-center gap-1.5 cursor-pointer"
                    style={{ background: 'linear-gradient(135deg, #4f46e5 0%, #6366f1 100%)' }}
                  >
                    <i className="fa-solid fa-plus"></i> Vincular Grupo de Gasto
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden p-3">
            <DataTable
              data={grupos}
              columns={columnasGrupos}
              isLoading={loadingGrupos}
              searchPlaceholder="Buscar grupo de gasto o grupo de WhatsApp..."
              exportFileName="Grupos_Limites_Gastos_WhatsApp"
              pageSizeDefault={15}
            />
          </div>
        </div>
      )}

      {/* =====================================================================
          PESTAÑA 3: CONEXIÓN WHATSAPP (QR + CAMBIO DE NÚMERO)
      ====================================================================== */}
      {tab === 'whatsapp' && (
        <div className="tzl-tab-crossfade grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-slate-900 m-0 flex items-center gap-2">
                <i className="fa-brands fa-whatsapp text-emerald-600 dark:text-emerald-400 text-xl"></i>
                Teléfono Vinculado de esta Empresa
              </h2>
              <span
                className={`px-3 py-1 rounded-full text-xs font-extrabold border ${
                  waConectado
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                    : estadoWa?.estadoConexion === 'CONECTANDO'
                    ? 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
                    : 'bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                }`}
              >
                {estadoWa?.estadoConexion || 'DESCONECTADO'}
              </span>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
              <div><strong>Instancia aislada:</strong> <span className="font-mono text-indigo-700 dark:text-indigo-400">{estadoWa?.instanceName || '—'}</span></div>
              <div><strong>Número actual:</strong> <span className="font-bold">{estadoWa?.numeroTelefono || 'No asignado'}</span></div>
              {estadoWa?.ultimaConexion && (
                <div><strong>Última conexión:</strong> {new Date(estadoWa.ultimaConexion).toLocaleString('es-VE')}</div>
              )}
              <div className="text-slate-500 pt-1">{estadoWa?.mensajeEstado}</div>
            </div>

            {!waConectado ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-extrabold text-slate-700 uppercase mb-1">
                    Número de WhatsApp de la Empresa (con código de país)
                  </label>
                  <input
                    type="text"
                    value={telefonoInput}
                    onChange={(e) => setTelefonoInput(e.target.value)}
                    placeholder="Ej: +58 412 1234567"
                    className="form-input w-full h-10 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-900 bg-white"
                  />
                </div>
                {canConfigure && (
                  <button
                    type="button"
                    disabled={conectarWaMut.isPending}
                    onClick={() => conectarWaMut.mutate(telefonoInput)}
                    className="w-full h-10 rounded-xl text-sm font-extrabold text-white shadow-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    style={{ background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)' }}
                  >
                    <i className={`fa-solid ${conectarWaMut.isPending ? 'fa-spinner fa-spin' : 'fa-qrcode'}`}></i>
                    {conectarWaMut.isPending ? 'Generando QR...' : 'Conectar WhatsApp y Generar QR'}
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2.5 pt-2">
                {canConfigure && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setTab('grupos');
                        handleSincronizarGruposWa();
                      }}
                      className="px-4 py-2 rounded-xl text-xs font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fa-solid fa-rotate"></i> Leer Grupos de WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNuevoTelefonoInput('');
                        setModalCambiarNumero(true);
                      }}
                      className="px-4 py-2 rounded-xl text-xs font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30 flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fa-solid fa-repeat"></i> Cambiar Número
                    </button>
                    <button
                      type="button"
                      disabled={desconectarWaMut.isPending}
                      onClick={() => desconectarWaMut.mutate()}
                      className="px-4 py-2 rounded-xl text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30 flex items-center gap-1.5 cursor-pointer"
                    >
                      <i className="fa-solid fa-plug-circle-xmark"></i> Desconectar
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/30 text-xs text-sky-900 dark:text-sky-200 space-y-1">
              <div className="font-extrabold"><i className="fa-solid fa-shield-halved mr-1.5"></i>Privacidad y Cambio de Número</div>
              <p className="m-0 leading-relaxed">
                • TrazaLac <strong>solo escucha</strong> los grupos que vincules explícitamente en la pestaña <em>Grupos y Límites</em>.<br />
                • Si algún día cambias de número de teléfono, pulsa <strong>Cambiar Número</strong>: no se pierde ningún gasto histórico ni límite; basta con agregar el nuevo número a tus mismos grupos de WhatsApp.
              </p>
            </div>
          </div>

          {/* PANEL VISOR DE QR EN VIVO */}
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs flex flex-col items-center justify-center text-center min-h-[320px]">
            {waConectado ? (
              <div className="space-y-3">
                <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center text-3xl mx-auto">
                  <i className="fa-solid fa-circle-check"></i>
                </div>
                <h3 className="text-base font-extrabold text-emerald-800 dark:text-emerald-300 m-0">¡WhatsApp Enlazado y Activo!</h3>
                <p className="text-xs text-slate-600 max-w-sm m-0">
                  Cualquier gasto escrito o foto de factura enviada en tus grupos vinculados se registrará automáticamente en segundos.
                </p>
              </div>
            ) : qrData?.qrBase64 ? (
              <div className="space-y-3">
                <div className="text-xs font-extrabold text-slate-700 uppercase">
                  Escanea este QR en WhatsApp → Dispositivos vinculados
                </div>
                <div className="p-3 bg-white rounded-2xl border-2 border-emerald-400 inline-block shadow-md">
                  <img
                    src={qrData.qrBase64.startsWith('data:') ? qrData.qrBase64 : `data:image/png;base64,${qrData.qrBase64}`}
                    alt="Código QR WhatsApp"
                    className="w-60 h-60 object-contain"
                  />
                </div>
                {qrData.pairingCode && (
                  <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/30 text-xs">
                    Código alternativo de 8 dígitos:{' '}
                    <strong className="font-mono text-indigo-800 dark:text-indigo-300 text-sm tracking-widest">{qrData.pairingCode}</strong>
                  </div>
                )}
                <div className="text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
                  <i className="fa-solid fa-spinner fa-spin text-emerald-600"></i>
                  Verificando conexión automáticamente cada 3 segundos...
                </div>
                <button
                  type="button"
                  onClick={() => conectarWaMut.mutate(telefonoInput)}
                  className="btn-outline px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                >
                  <i className="fa-solid fa-rotate mr-1"></i> Regenerar QR
                </button>
              </div>
            ) : (
              <div className="space-y-2 max-w-sm">
                <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center text-2xl mx-auto">
                  <i className="fa-solid fa-qrcode"></i>
                </div>
                <div className="text-sm font-extrabold text-slate-700">Aquí aparecerá tu Código QR</div>
                <p className="text-xs text-slate-500 m-0">
                  Ingresa el número de teléfono dedicado de esta empresa y pulsa <strong>Conectar WhatsApp y Generar QR</strong>.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          PESTAÑA 4: ANÁLISIS Y REPORTES
      ====================================================================== */}
      {tab === 'analisis' && (
        <div className="tzl-tab-crossfade space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Por Grupo */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900 m-0">
                <i className="fa-solid fa-layer-group text-indigo-600 dark:text-indigo-400 mr-1.5"></i> Gasto por Grupo (Período)
              </h3>
              {(resumen?.porGrupo || []).length === 0 ? (
                <div className="text-xs text-slate-400 py-4 text-center">Sin datos en el período</div>
              ) : (
                <div className="space-y-2.5">
                  {resumen!.porGrupo.map((g) => {
                    const max = Math.max(...resumen!.porGrupo.map((x) => x.totalUSD), 1);
                    const pct = Math.round((g.totalUSD / max) * 100);
                    return (
                      <div key={g.grupoGastoId} className="space-y-1">
                        <div className="flex justify-between text-xs font-bold">
                          <span className="truncate">{g.grupoNombre}</span>
                          <span className="font-mono text-emerald-700 dark:text-emerald-400">${Number(g.totalUSD).toFixed(2)} ({g.cantidad})</span>
                        </div>
                        <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Por Categoría + Crear Categoría */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900 m-0">
                <i className="fa-solid fa-tags text-amber-600 dark:text-amber-400 mr-1.5"></i> Gasto por Categoría
              </h3>
              {(resumen?.porCategoria || []).length === 0 ? (
                <div className="text-xs text-slate-400 py-4 text-center">Sin gastos categorizados aún</div>
              ) : (
                <div className="space-y-2.5">
                  {resumen!.porCategoria.map((c, i) => {
                    const total = Math.max(resumen?.totalPeriodoUSD || 1, 1);
                    const pct = Math.round((c.totalUSD / total) * 100);
                    return (
                      <div key={i} className="space-y-1">
                        <div className="flex justify-between text-xs font-bold">
                          <span className="flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                            {c.categoriaNombre}
                          </span>
                          <span className="font-mono">${Number(c.totalUSD).toFixed(2)} ({pct}%)</span>
                        </div>
                        <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: c.color }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {canConfigure && (
                <div className="pt-3 border-t border-slate-200 flex items-center gap-2">
                  <input
                    type="color"
                    value={nuevaCatColor}
                    onChange={(e) => setNuevaCatColor(e.target.value)}
                    className="w-8 h-8 rounded border border-slate-300 cursor-pointer shrink-0"
                    title="Color de categoría"
                  />
                  <input
                    type="text"
                    value={nuevaCatNombre}
                    onChange={(e) => setNuevaCatNombre(e.target.value)}
                    placeholder="Nueva categoría..."
                    className="form-input flex-1 h-8 rounded-lg border border-slate-300 px-2.5 text-xs font-semibold"
                  />
                  <button
                    type="button"
                    disabled={!nuevaCatNombre.trim() || crearCategoriaMut.isPending}
                    onClick={() => crearCategoriaMut.mutate()}
                    className="px-3 h-8 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                  >
                    + Crear
                  </button>
                </div>
              )}
            </div>

            {/* Por Persona que Reporta */}
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900 m-0">
                <i className="fa-solid fa-users text-emerald-600 dark:text-emerald-400 mr-1.5"></i> Top Reportantes
              </h3>
              {(resumen?.porPersona || []).length === 0 ? (
                <div className="text-xs text-slate-400 py-4 text-center">Sin reportes registrados</div>
              ) : (
                <div className="space-y-2">
                  {resumen!.porPersona.map((p, idx) => (
                    <div key={idx} className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                      <div>
                        <div className="font-extrabold text-slate-800">{p.nombre}</div>
                        {p.telefono && <div className="text-[10px] text-slate-400 font-mono">{p.telefono}</div>}
                      </div>
                      <div className="text-right font-mono">
                        <div className="font-black text-emerald-700 dark:text-emerald-400">${Number(p.totalUSD).toFixed(2)}</div>
                        <div className="text-[10px] text-slate-500">{p.cantidad} gasto(s)</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden p-3">
            <div className="px-2 py-2.5 border-b border-slate-200 font-extrabold text-sm text-slate-800 mb-2">
              Evolución Diaria de Gastos (Exportable a Excel)
            </div>
            <DataTable
              data={resumen?.serieDiaria || []}
              columns={columnasSerieDiaria}
              searchPlaceholder="Buscar fecha..."
              exportFileName={`Resumen_Diario_Gastos_${fechaDesde}_al_${fechaHasta}`}
              pageSizeDefault={15}
            />
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL VINCULAR / EDITAR GRUPO DE GASTO
      ====================================================================== */}
      {modalGrupoOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto"
          onClick={() => setModalGrupoOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-white rounded-2xl border border-slate-300 shadow-2xl overflow-hidden my-auto"
          >
            <div
              className="px-5 py-4 flex items-center justify-between text-white"
              style={{ background: 'linear-gradient(135deg, #0f172a 0%, #4338ca 100%)' }}
            >
              <div>
                <h3 className="m-0 text-base font-extrabold">
                  {grupoEditandoId ? 'Editar Grupo de Gasto' : 'Vincular Nuevo Grupo de Gasto'}
                </h3>
                <p className="m-0 text-xs text-indigo-200">Configura el grupo de WhatsApp y su límite diario en USD</p>
              </div>
              <button type="button" onClick={() => setModalGrupoOpen(false)} className="text-2xl text-white/80 hover:text-white cursor-pointer">
                &times;
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                guardarGrupoMut.mutate();
              }}
              className="p-5 space-y-4 text-xs max-h-[80vh] overflow-y-auto"
            >
              <div>
                <label className="block font-extrabold text-slate-700 uppercase mb-1">
                  Grupo de WhatsApp (leído del teléfono conectado)
                </label>
                <SearchableSelect
                  value={formGrupo.whatsAppGroupJid || ''}
                  onChange={(val) => {
                    const jid = String(val || '');
                    const found = gruposWaDisponibles.find((x) => x.jid === jid);
                    setFormGrupo((prev) => ({
                      ...prev,
                      whatsAppGroupJid: jid,
                      whatsAppGroupNombre: found?.nombre || prev.whatsAppGroupNombre || '',
                      nombre: prev.nombre || found?.nombre || '',
                    }));
                  }}
                  options={opcionesGruposWa}
                  placeholder="Seleccionar grupo de WhatsApp..."
                />
              </div>

              <div>
                <label className="block font-extrabold text-slate-700 uppercase mb-1">Nombre / Centro de Costo *</label>
                <input
                  type="text"
                  required
                  value={formGrupo.nombre}
                  onChange={(e) => setFormGrupo({ ...formGrupo, nombre: e.target.value })}
                  placeholder="Ej: Oficina Administrativa, Taller Flota, Finca..."
                  className="w-full h-10 rounded-xl border border-slate-300 px-3 font-bold text-slate-900"
                />
              </div>

              {/* MODO DE CONTROL DE PRESUPUESTO: CON LÍMITE vs LIBRE */}
              <div>
                <label className="block font-extrabold text-slate-700 uppercase mb-1.5">Tipo de Control de Límite</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setModoLibreGrupo(false);
                      if (Number(formGrupo.limiteDiarioUSD || 0) <= 0) {
                        setFormGrupo((prev) => ({ ...prev, limiteDiarioUSD: 50 }));
                      }
                    }}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                      !modoLibreGrupo
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <i className="fa-solid fa-gauge-high"></i> Con Límite Diario
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setModoLibreGrupo(true);
                      setFormGrupo((prev) => ({ ...prev, limiteDiarioUSD: 0, limiteSemanalUSD: null }));
                    }}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                      modoLibreGrupo
                        ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <i className="fa-solid fa-infinity"></i> LIBRE (Sin límite)
                  </button>
                </div>
              </div>

              {modoLibreGrupo ? (
                <div className="p-3 rounded-xl bg-teal-50 dark:bg-teal-500/10 border border-teal-200 dark:border-teal-500/30 text-teal-900 dark:text-teal-200 text-xs font-semibold flex items-start gap-2">
                  <i className="fa-solid fa-infinity text-teal-600 mt-0.5"></i>
                  <span>
                    <strong>Modo LIBRE activo:</strong> todos los gastos de este grupo se registran automáticamente sin tope diario ni alertas de límite excedido (mantiene activa la protección anti-duplicados y la lectura IA).
                  </span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-extrabold text-slate-700 uppercase mb-1">Límite Diario (USD) *</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={formGrupo.limiteDiarioUSD}
                        onChange={(e) => setFormGrupo({ ...formGrupo, limiteDiarioUSD: Number(e.target.value) })}
                        className="w-full h-10 rounded-xl border border-slate-300 px-3 font-black text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block font-extrabold text-slate-700 uppercase mb-1">Límite Semanal (Opc.)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={formGrupo.limiteSemanalUSD ?? ''}
                        onChange={(e) =>
                          setFormGrupo({ ...formGrupo, limiteSemanalUSD: e.target.value ? Number(e.target.value) : null })
                        }
                        placeholder="Opcional"
                        className="w-full h-10 rounded-xl border border-slate-300 px-3 font-bold text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block font-extrabold text-slate-700 uppercase mb-1">Alerta Preventiva (%)</label>
                      <input
                        type="number"
                        min="10"
                        max="100"
                        value={formGrupo.alertaPorcentaje}
                        onChange={(e) => setFormGrupo({ ...formGrupo, alertaPorcentaje: Number(e.target.value) || 80 })}
                        className="w-full h-10 rounded-xl border border-slate-300 px-3 font-bold text-slate-900"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-extrabold text-slate-700 uppercase mb-1">Acción al Exceder Límite Diario</label>
                    <SearchableSelect
                      value={formGrupo.accionExceso}
                      onChange={(val) => setFormGrupo({ ...formGrupo, accionExceso: String(val || 'ALERTA_ADMIN') })}
                      options={[
                        { value: 'ALERTA_ADMIN', label: 'Registrar + Enviar Alerta Push al Admin' },
                        { value: 'PENDIENTE_APROBACION', label: 'Retener como Pendiente de Aprobación + Alerta Admin' },
                      ]}
                    />
                  </div>
                </>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formGrupo.exigirFoto}
                    onChange={(e) => setFormGrupo({ ...formGrupo, exigirFoto: e.target.checked })}
                  />
                  <span className="font-bold text-slate-700">Exigir foto obligatoria (apagado = opcional)</span>
                </label>

                <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formGrupo.responderEnGrupo}
                    onChange={(e) => setFormGrupo({ ...formGrupo, responderEnGrupo: e.target.checked })}
                  />
                  <span className="font-bold text-slate-700">
                    {modoLibreGrupo ? 'Responder en el grupo confirmando registro' : 'Responder en el grupo con saldo restante'}
                  </span>
                </label>

                <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formGrupo.incluirEnPyL}
                    onChange={(e) => setFormGrupo({ ...formGrupo, incluirEnPyL: e.target.checked })}
                  />
                  <span className="font-bold text-slate-700">Incluir en Administración (P&amp;L)</span>
                </label>

                <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formGrupo.activo}
                    onChange={(e) => setFormGrupo({ ...formGrupo, activo: e.target.checked })}
                  />
                  <span className="font-bold text-slate-700">Grupo activo</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalGrupoOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-slate-600 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardarGrupoMut.isPending}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {guardarGrupoMut.isPending ? 'Guardando...' : 'Guardar Grupo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL REGISTRAR / EDITAR GASTO MANUAL
      ====================================================================== */}
      {modalGastoOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto"
          onClick={() => setModalGastoOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white rounded-2xl border border-slate-300 shadow-2xl overflow-hidden my-auto"
          >
            <div
              className="px-5 py-4 flex items-center justify-between text-white"
              style={{ background: 'linear-gradient(135deg, #065f46 0%, #059669 100%)' }}
            >
              <h3 className="m-0 text-base font-extrabold">
                {gastoEditando ? `Editar Gasto #${gastoEditando.id}` : 'Registrar Gasto Operativo'}
              </h3>
              <button type="button" onClick={() => setModalGastoOpen(false)} className="text-2xl text-white/80 hover:text-white cursor-pointer">
                &times;
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                guardarGastoMut.mutate();
              }}
              className="p-5 space-y-3.5 text-xs max-h-[80vh] overflow-y-auto"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-extrabold text-slate-700 uppercase mb-1">Grupo de Gasto *</label>
                  <SearchableSelect
                    value={formGasto.grupoGastoId ? String(formGasto.grupoGastoId) : ''}
                    onChange={(val) => setFormGasto({ ...formGasto, grupoGastoId: Number(val || 0) })}
                    options={grupos.map((g) => ({ value: String(g.id), label: g.nombre }))}
                    placeholder="Seleccionar grupo..."
                  />
                </div>
                <div>
                  <label className="block font-extrabold text-slate-700 uppercase mb-1">Categoría</label>
                  <SearchableSelect
                    value={formGasto.categoriaId ? String(formGasto.categoriaId) : ''}
                    onChange={(val) => setFormGasto({ ...formGasto, categoriaId: Number(val || 0) })}
                    options={categorias.map((c) => ({ value: String(c.id), label: c.nombre }))}
                    placeholder="Categoría..."
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-extrabold text-slate-700 uppercase mb-1">Fecha *</label>
                  <input
                    type="date"
                    required
                    value={formGasto.fecha}
                    onChange={(e) => setFormGasto({ ...formGasto, fecha: e.target.value })}
                    className="w-full h-9 rounded-lg border border-slate-300 px-2.5 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-extrabold text-slate-700 uppercase mb-1">Moneda Factura *</label>
                  <SearchableSelect
                    value={formGasto.monedaOriginal}
                    onChange={(val) => setFormGasto({ ...formGasto, monedaOriginal: (val === 'BS' ? 'BS' : 'USD') })}
                    options={[
                      { value: 'USD', label: 'USD ($)' },
                      { value: 'BS', label: 'Bolívares (Bs)' },
                    ]}
                  />
                </div>
                <div>
                  <label className="block font-extrabold text-slate-700 uppercase mb-1">
                    Monto ({formGasto.monedaOriginal}) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={formGasto.montoOriginal}
                    onChange={(e) => setFormGasto({ ...formGasto, montoOriginal: e.target.value })}
                    className="w-full h-9 rounded-lg border border-slate-300 px-2.5 font-black"
                  />
                </div>
              </div>

              {formGasto.monedaOriginal === 'BS' && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                  <label className="block font-extrabold text-amber-900 uppercase mb-1">
                    Valor exacto en USD (Opcional — si lo dejas vacío se convierte con Tasa BCV del día)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formGasto.montoUsdUsuario}
                    onChange={(e) => setFormGasto({ ...formGasto, montoUsdUsuario: e.target.value })}
                    placeholder="Ej: 15.00"
                    className="w-full h-9 rounded-lg border border-amber-300 bg-white px-2.5 font-bold"
                  />
                </div>
              )}

              <div>
                <label className="block font-extrabold text-slate-700 uppercase mb-1">Descripción de la Compra *</label>
                <input
                  type="text"
                  required
                  value={formGasto.descripcion}
                  onChange={(e) => setFormGasto({ ...formGasto, descripcion: e.target.value })}
                  placeholder="Ej: 2 resmas de papel carta + bolígrafos"
                  className="w-full h-9 rounded-lg border border-slate-300 px-3 font-semibold"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-extrabold text-slate-700 uppercase mb-1">Proveedor (Opcional)</label>
                  <input
                    type="text"
                    value={formGasto.proveedor}
                    onChange={(e) => setFormGasto({ ...formGasto, proveedor: e.target.value })}
                    className="w-full h-9 rounded-lg border border-slate-300 px-3"
                  />
                </div>
                <div>
                  <label className="block font-extrabold text-slate-700 uppercase mb-1">Nº Factura (Opcional)</label>
                  <input
                    type="text"
                    value={formGasto.numeroFactura}
                    onChange={(e) => setFormGasto({ ...formGasto, numeroFactura: e.target.value })}
                    className="w-full h-9 rounded-lg border border-slate-300 px-3"
                  />
                </div>
              </div>

              {!gastoEditando && (
                <div>
                  <label className="block font-extrabold text-slate-700 uppercase mb-1">Foto del Recibo (Opcional)</label>
                  <input type="file" accept="image/*" onChange={handleArchivoFoto} className="text-xs" />
                </div>
              )}

              <div>
                <label className="block font-extrabold text-slate-700 uppercase mb-1">Nota Administrativa</label>
                <input
                  type="text"
                  value={formGasto.observacionAdmin}
                  onChange={(e) => setFormGasto({ ...formGasto, observacionAdmin: e.target.value })}
                  className="w-full h-9 rounded-lg border border-slate-300 px-3"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalGastoOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-slate-600 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardarGastoMut.isPending}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {guardarGastoMut.isPending ? 'Guardando...' : 'Guardar Gasto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL CAMBIAR NÚMERO DE WHATSAPP
      ====================================================================== */}
      {modalCambiarNumero && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
          onClick={() => setModalCambiarNumero(false)}
        >
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-white rounded-2xl border border-slate-300 shadow-2xl p-5 space-y-4">
            <h3 className="m-0 text-base font-extrabold text-slate-900 flex items-center gap-2">
              <i className="fa-solid fa-repeat text-indigo-600"></i> Cambiar Número de WhatsApp
            </h3>
            <p className="m-0 text-xs text-slate-600 leading-relaxed">
              Cerraremos la sesión del número anterior y generaremos un QR nuevo. <strong>No perderás ningún gasto histórico ni límites</strong>; solo asegúrate de agregar el nuevo número a tus grupos de WhatsApp.
            </p>
            <div>
              <label className="block text-xs font-extrabold text-slate-700 uppercase mb-1">Nuevo Número (con código de país)</label>
              <input
                type="text"
                value={nuevoTelefonoInput}
                onChange={(e) => setNuevoTelefonoInput(e.target.value)}
                placeholder="Ej: +58 414 9876543"
                className="w-full h-10 rounded-xl border border-slate-300 px-3 text-sm font-bold"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalCambiarNumero(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!nuevoTelefonoInput.trim() || cambiarNumMut.isPending}
                onClick={() => cambiarNumMut.mutate(nuevoTelefonoInput)}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
              >
                {cambiarNumMut.isPending ? 'Cambiando...' : 'Confirmar y Generar QR'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DESGLOSE DE ÍTEMS DE FACTURA */}
      {gastoItemsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto"
          onClick={() => setGastoItemsModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-white rounded-2xl border border-slate-300 shadow-2xl overflow-hidden my-auto"
          >
            <div
              className="px-5 py-4 flex items-center justify-between text-white"
              style={{ background: 'linear-gradient(135deg, #0f172a 0%, #4338ca 100%)' }}
            >
              <div>
                <h3 className="m-0 text-base font-extrabold">
                  Desglose de Factura — Gasto #{gastoItemsModal.gasto.id}
                </h3>
                <p className="m-0 text-xs text-indigo-200 mt-0.5">
                  {gastoItemsModal.gasto.grupoNombre}
                  {gastoItemsModal.gasto.proveedor ? ` • ${gastoItemsModal.gasto.proveedor}` : ''}
                  {gastoItemsModal.gasto.numeroFactura ? ` • Fac. ${gastoItemsModal.gasto.numeroFactura}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGastoItemsModal(null)}
                className="text-2xl text-white/80 hover:text-white cursor-pointer"
              >
                &times;
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold uppercase text-slate-600">
                      <th className="py-2.5 px-3 text-center w-14">Cant.</th>
                      <th className="py-2.5 px-3 text-left">Producto / Artículo</th>
                      <th className="py-2.5 px-3 text-right w-28">P. Unitario</th>
                      <th className="py-2.5 px-3 text-right w-32">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {gastoItemsModal.items.map((it, idx) => {
                      const sym = String(it.moneda || gastoItemsModal.gasto.monedaOriginal).toUpperCase() === 'BS' ? 'Bs. ' : '$';
                      return (
                        <tr key={idx}>
                          <td className="py-2 px-3 text-center font-mono font-bold">{it.cantidad}</td>
                          <td className="py-2 px-3 font-semibold">{it.descripcion}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-500">
                            {it.precioUnitario != null ? `${sym}${Number(it.precioUnitario).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-extrabold">
                            {sym}{Number(it.subtotal || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                <div>
                  <span className="text-slate-500 font-bold">Total Factura: </span>
                  <strong className="font-mono text-sm text-emerald-700 dark:text-emerald-400">
                    ${Number(gastoItemsModal.gasto.montoUSD).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </strong>
                  <span className="text-slate-500 font-mono ml-2">
                    (Bs. {Number(gastoItemsModal.gasto.montoBs).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {gastoItemsModal.gasto.fotoComprobante && (
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox({
                          src: gastoItemsModal.gasto.fotoComprobante!,
                          title: `Comprobante Gasto #${gastoItemsModal.gasto.id}`,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold cursor-pointer"
                    >
                      <i className="fa-solid fa-image mr-1"></i> Ver Foto
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => exportarItemsExcel(gastoItemsModal.gasto, gastoItemsModal.items)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                  >
                    <i className="fa-solid fa-file-excel mr-1"></i> Exportar Excel
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* LIGHTBOX FOTO COMPROBANTE */}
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

export default GastosOperativosPage;
