import React, { useEffect, useMemo, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import Swal from 'sweetalert2';
import { sistemaApi } from '@/api/sistema.api';
import { useAuthStore } from '@/stores/authStore';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import type {
  MatrizSeguridadCompletaDto,
  PermisoRbacDto,
  RolDto,
  CrearRolDto,
} from '@/types';

const ACCIONES_ESTANDAR = {
  VER: ['VER'],
  CREAR: ['CREAR', 'AGREGAR'],
  EDITAR: ['EDITAR'],
  ELIMINAR: ['ELIMINAR'],
};

const SUGERENCIAS_ACCIONES = ['VER', 'CREAR', 'EDITAR', 'ELIMINAR', 'APROBAR', 'EXPORTAR', 'ANULAR', 'IMPRIMIR'];

const normalizarCodigo = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

const esAccionEnGrupo = (accion: string, grupo: string[]) =>
  grupo.includes(String(accion || '').trim().toUpperCase());

export const PermisosPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { isSuperAdmin, isAdmin } = useAuthStore();
  const esSuperAdmin = isSuperAdmin();
  const esAdmin = isAdmin();
  const puedeGestionarRoles = esAdmin || esSuperAdmin;

  // Pestaña activa: 'matriz' | 'roles' | 'metricas'
  const [tabActiva, setTabActiva] = useState<'matriz' | 'roles' | 'metricas'>('matriz');

  // Rol activo seleccionado por ID (100% dinámico desde BD)
  const [rolActivoId, setRolActivoId] = useState<number | null>(null);
  const [busquedaModulo, setBusquedaModulo] = useState<string>('');
  const [filtroAcceso, setFiltroAcceso] = useState<'TODOS' | 'CON_ACCESO' | 'SIN_ACCESO'>('TODOS');
  const [menuEstructuraAbierto, setMenuEstructuraAbierto] = useState(false);
  const menuEstructuraRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuEstructuraRef.current && !menuEstructuraRef.current.contains(e.target as Node)) {
        setMenuEstructuraAbierto(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Estados modal Rol (Crear / Editar)
  const [modalRolAbierto, setModalRolAbierto] = useState(false);
  const [rolEditarId, setRolEditarId] = useState<number | null>(null);
  const [formRol, setFormRol] = useState<CrearRolDto>({
    codigo: '',
    nombre: '',
    descripcion: '',
    activo: true,
  });

  // Estados modal Nuevo Módulo
  const [modalModuloAbierto, setModalModuloAbierto] = useState(false);
  const [codigoModuloManual, setCodigoModuloManual] = useState(false);
  const [formModulo, setFormModulo] = useState({
    nombre: '',
    codigo: '',
    icono: 'fa-cube',
    crearAccionesBase: true,
  });

  // Estados modal Nueva Acción / Permiso
  const [modalAccionAbierto, setModalAccionAbierto] = useState(false);
  const [codigoAccionManual, setCodigoAccionManual] = useState(false);
  const [formAccion, setFormAccion] = useState({
    moduloId: 0,
    accion: '',
    nombre: '',
    codigo: '',
    descripcion: '',
  });

  // Query: Roles del sistema (TB_ROLES)
  const { data: roles = [], isLoading: cargandoRoles, refetch: refetchRoles } = useQuery<RolDto[]>({
    queryKey: ['roles-sistema'],
    queryFn: () => sistemaApi.getRoles(false),
  });

  // Query: Matriz completa RBAC (TB_ROLES + TB_MODULOS + TB_PERMISOS + TB_ROL_PERMISOS)
  const {
    data: matrizData,
    isLoading: cargandoMatriz,
    refetch: refetchPermisos,
  } = useQuery<MatrizSeguridadCompletaDto>({
    queryKey: ['permisos-matriz'],
    queryFn: () => sistemaApi.getMatrizPermisos(),
  });

  // Query: Widgets / Secciones de Métricas del Dashboard (TB_DASHBOARD_WIDGETS)
  const { data: widgetsDashboard = [], isLoading: cargandoWidgets } = useQuery<any[]>({
    queryKey: ['dashboard-widgets-config'],
    queryFn: () => sistemaApi.getWidgetsDashboard(false),
    enabled: esAdmin,
  });

  // Roles visibles (solo un SUPERADMIN real ve el rol SUPERADMIN; para ADMIN queda oculto)
  const rolesDisponibles = useMemo(() => {
    const base = roles.length > 0 ? roles : matrizData?.roles || [];
    if (!esSuperAdmin) {
      return base.filter((r) => {
        const cod = String(r.codigo || '').toUpperCase();
        return cod !== 'SUPERADMIN' && cod !== 'SUPER_ADMIN';
      });
    }
    return base;
  }, [roles, matrizData?.roles, esSuperAdmin]);

  // Auto-seleccionar un rol editable cuando cargan los roles
  useEffect(() => {
    if (rolesDisponibles.length === 0) return;
    const existeActual = rolesDisponibles.some((r) => r.id === rolActivoId);
    if (!existeActual) {
      const primerEditable = rolesDisponibles.find(
        (r) => !['ADMIN', 'SUPERADMIN', 'SUPER_ADMIN'].includes(String(r.codigo || '').toUpperCase())
      );
      setRolActivoId((primerEditable || rolesDisponibles[0]).id);
    }
  }, [rolesDisponibles, rolActivoId]);

  const rolSeleccionado = useMemo(
    () => rolesDisponibles.find((r) => r.id === rolActivoId) || null,
    [rolesDisponibles, rolActivoId]
  );

  const esRolPrivilegiado = useMemo(() => {
    const cod = String(rolSeleccionado?.codigo || '').toUpperCase();
    return cod === 'ADMIN' || cod === 'SUPERADMIN' || cod === 'SUPER_ADMIN';
  }, [rolSeleccionado]);

  // Set de IDs de permisos concedidos al rol seleccionado
  const permisosConcedidosSet = useMemo(() => {
    if (!rolSeleccionado || !matrizData?.matrizPorRol) return new Set<number>();
    const entrada = matrizData.matrizPorRol.find((m) => m.rolId === rolSeleccionado.id);
    return new Set<number>(entrada?.permisosAsignadosIds || []);
  }, [rolSeleccionado, matrizData?.matrizPorRol]);

  // Agrupar permisos por módulo (100% desde TB_MODULOS y TB_PERMISOS; nunca ocultar módulos nuevos con 0 permisos)
  const modulosConPermisosBase = useMemo(() => {
    const modulos = matrizData?.modulos || [];
    const permisos = matrizData?.permisos || [];

    return modulos.map((mod) => {
      const permsMod = permisos.filter((p) => p.moduloId === mod.id);
      const permVer = permsMod.find((p) => esAccionEnGrupo(p.accion, ACCIONES_ESTANDAR.VER));
      const permCrear = permsMod.find((p) => esAccionEnGrupo(p.accion, ACCIONES_ESTANDAR.CREAR));
      const permEditar = permsMod.find((p) => esAccionEnGrupo(p.accion, ACCIONES_ESTANDAR.EDITAR));
      const permEliminar = permsMod.find((p) => esAccionEnGrupo(p.accion, ACCIONES_ESTANDAR.ELIMINAR));
      const usadosIds = new Set(
        [permVer?.id, permCrear?.id, permEditar?.id, permEliminar?.id].filter(Boolean) as number[]
      );
      const otrasAcciones = permsMod.filter((p) => !usadosIds.has(p.id));
      const activosEnModulo = esRolPrivilegiado
        ? permsMod.length
        : permsMod.filter((p) => permisosConcedidosSet.has(p.id)).length;

      return {
        modulo: mod,
        todosPermisos: permsMod,
        permVer,
        permCrear,
        permEditar,
        permEliminar,
        otrasAcciones,
        activosEnModulo,
      };
    });
  }, [matrizData?.modulos, matrizData?.permisos, esRolPrivilegiado, permisosConcedidosSet]);

  const modulosConPermisos = useMemo(() => {
    const termino = busquedaModulo.trim().toLowerCase();

    return modulosConPermisosBase.filter((item) => {
      if (filtroAcceso === 'CON_ACCESO' && item.activosEnModulo === 0) return false;
      if (filtroAcceso === 'SIN_ACCESO' && item.activosEnModulo > 0) return false;
      if (!termino) return true;
      return (
        item.modulo.nombre.toLowerCase().includes(termino) ||
        item.modulo.codigo.toLowerCase().includes(termino) ||
        item.todosPermisos.some(
          (p) =>
            p.nombre.toLowerCase().includes(termino) ||
            p.codigo.toLowerCase().includes(termino) ||
            p.accion.toLowerCase().includes(termino)
        )
      );
    });
  }, [modulosConPermisosBase, busquedaModulo, filtroAcceso]);

  const totalPermisosSistema = matrizData?.permisos?.length || 0;
  const totalPermisosActivosRol = esRolPrivilegiado ? totalPermisosSistema : permisosConcedidosSet.size;
  const opcionesModulosSelect = useMemo(
    () =>
      (matrizData?.modulos || []).map((m) => ({
        value: String(m.id),
        label: `${m.nombre} (${m.codigo})`,
      })),
    [matrizData?.modulos]
  );

  const toggleWidgetMutation = useMutation({
    mutationFn: ({ id, activo }: { id: number; activo: boolean }) =>
      sistemaApi.toggleWidgetDashboard(id, activo),
    onSuccess: (res) => {
      toast.success(res?.message || 'Configuración de métricas actualizada');
      queryClient.invalidateQueries({ queryKey: ['dashboard-widgets-config'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-widgets-visibles'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al actualizar configuración de métricas');
    },
  });

  // Mutación: Toggle de un permiso atómico real (POST /api/permisos/matriz/toggle) con actualización optimista
  const toggleMutation = useMutation({
    mutationFn: ({
      rolId,
      permisoId,
      concedido,
    }: {
      rolId: number;
      permisoId: number;
      concedido: boolean;
    }) => sistemaApi.toggleRolPermiso(rolId, permisoId, concedido),
    onMutate: async ({ rolId, permisoId, concedido }) => {
      await queryClient.cancelQueries({ queryKey: ['permisos-matriz'] });
      const prev = queryClient.getQueryData<MatrizSeguridadCompletaDto>(['permisos-matriz']);
      if (prev) {
        const nextMatriz = prev.matrizPorRol.map((m) => {
          if (m.rolId !== rolId) return m;
          const set = new Set(m.permisosAsignadosIds);
          if (concedido) set.add(permisoId);
          else set.delete(permisoId);
          return { ...m, permisosAsignadosIds: Array.from(set) };
        });
        queryClient.setQueryData<MatrizSeguridadCompletaDto>(['permisos-matriz'], {
          ...prev,
          matrizPorRol: nextMatriz,
        });
      }
      return { prev };
    },
    onSuccess: (res) => {
      toast.success(res?.message || 'Permiso actualizado correctamente');
    },
    onError: (err: any, _vars, ctx) => {
      if (ctx?.prev) {
        queryClient.setQueryData(['permisos-matriz'], ctx.prev);
      }
      toast.error(err.response?.data?.message || 'Error al actualizar permiso');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['permisos-matriz'] });
    },
  });

  // Mutación: Guardar bloque de permisos para un rol (ej. Todo/Nada por módulo)
  const guardarBloqueMutation = useMutation({
    mutationFn: ({ rolId, permisosIds }: { rolId: number; permisosIds: number[] }) =>
      sistemaApi.guardarRolPermisos(rolId, permisosIds),
    onSuccess: (res) => {
      toast.success(res?.message || 'Permisos del módulo actualizados');
      queryClient.invalidateQueries({ queryKey: ['permisos-matriz'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al actualizar permisos del módulo');
    },
  });

  const handleToggleModuloCompleto = (permisosDelModulo: PermisoRbacDto[], activarTodos: boolean) => {
    if (!rolSeleccionado || esRolPrivilegiado) return;
    const nextSet = new Set<number>(permisosConcedidosSet);
    permisosDelModulo.forEach((p) => {
      if (activarTodos) nextSet.add(p.id);
      else nextSet.delete(p.id);
    });
    guardarBloqueMutation.mutate({
      rolId: rolSeleccionado.id,
      permisosIds: Array.from(nextSet),
    });
  };

  // Mutación: Guardar Rol (Crear / Editar)
  const guardarRolMutation = useMutation({
    mutationFn: (data: CrearRolDto) => {
      if (rolEditarId) {
        return sistemaApi.actualizarRol(rolEditarId, data);
      }
      return sistemaApi.crearRol(data);
    },
    onSuccess: (res: any) => {
      const esNuevo = !rolEditarId;
      toast.success(esNuevo ? 'Nuevo rol creado. Ya puedes marcar sus permisos en la matriz.' : 'Rol actualizado exitosamente');
      queryClient.invalidateQueries({ queryKey: ['roles-sistema'] });
      queryClient.invalidateQueries({ queryKey: ['roles-sistema-activos'] });
      queryClient.invalidateQueries({ queryKey: ['permisos-matriz'] });
      if (esNuevo && res?.id) {
        setRolActivoId(Number(res.id));
        setTabActiva('matriz');
      }
      cerrarModalRol();
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al guardar el rol');
    },
  });

  // Mutación: Crear Módulo (+ opcionalmente 4 acciones estándar VER/CREAR/EDITAR/ELIMINAR)
  const crearModuloMutation = useMutation({
    mutationFn: async (payload: typeof formModulo) => {
      const codigoLimpio = normalizarCodigo(payload.codigo || payload.nombre);
      const nombreLimpio = payload.nombre.trim();
      const ordenSiguiente = (matrizData?.modulos?.length || 0) + 1;
      const res = await sistemaApi.crearModulo({
        codigo: codigoLimpio,
        nombre: nombreLimpio,
        icono: payload.icono.trim() || 'fa-cube',
        orden: ordenSiguiente,
        activo: true,
      });

      if (payload.crearAccionesBase && res?.id) {
        const accionesBase = [
          { accion: 'VER', etiqueta: 'Ver' },
          { accion: 'CREAR', etiqueta: 'Crear' },
          { accion: 'EDITAR', etiqueta: 'Editar' },
          { accion: 'ELIMINAR', etiqueta: 'Eliminar' },
        ];
        await Promise.all(
          accionesBase.map((a) =>
            sistemaApi
              .crearPermiso({
                moduloId: res.id,
                codigo: `${codigoLimpio}_${a.accion}`,
                nombre: `${a.etiqueta} ${nombreLimpio}`,
                accion: a.accion,
                activo: true,
              })
              .catch(() => null)
          )
        );
      }
      return res;
    },
    onSuccess: () => {
      toast.success('Módulo registrado y reflejado en la matriz de permisos.');
      queryClient.invalidateQueries({ queryKey: ['permisos-matriz'] });
      setModalModuloAbierto(false);
      setTabActiva('matriz');
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al crear el módulo');
    },
  });

  // Mutación: Crear Acción / Permiso Atómico
  const crearAccionMutation = useMutation({
    mutationFn: (payload: typeof formAccion) => {
      const mod = (matrizData?.modulos || []).find((m) => m.id === payload.moduloId);
      const accionLimpia = normalizarCodigo(payload.accion);
      const codigoFinal = normalizarCodigo(payload.codigo || `${mod?.codigo || 'MOD'}_${accionLimpia}`);
      return sistemaApi.crearPermiso({
        moduloId: payload.moduloId,
        codigo: codigoFinal,
        nombre: payload.nombre.trim() || `${accionLimpia} ${mod?.nombre || ''}`.trim(),
        accion: accionLimpia,
        descripcion: payload.descripcion.trim() || undefined,
        activo: true,
      });
    },
    onSuccess: () => {
      toast.success('Nueva acción creada y reflejada en la matriz.');
      queryClient.invalidateQueries({ queryKey: ['permisos-matriz'] });
      setModalAccionAbierto(false);
      setTabActiva('matriz');
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al crear la acción');
    },
  });

  const abrirModalCrearModulo = () => {
    setMenuEstructuraAbierto(false);
    setCodigoModuloManual(false);
    setFormModulo({ nombre: '', codigo: '', icono: 'fa-cube', crearAccionesBase: true });
    setModalModuloAbierto(true);
  };

  const abrirModalCrearAccion = (moduloIdPre?: number) => {
    setMenuEstructuraAbierto(false);
    setCodigoAccionManual(false);
    const modId = moduloIdPre || matrizData?.modulos?.[0]?.id || 0;
    setFormAccion({ moduloId: modId, accion: '', nombre: '', codigo: '', descripcion: '' });
    setModalAccionAbierto(true);
  };

  const handleSubmitModulo = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formModulo.nombre.trim() || !normalizarCodigo(formModulo.codigo || formModulo.nombre)) {
      toast.error('Ingresa el nombre y código del módulo.');
      return;
    }
    crearModuloMutation.mutate(formModulo);
  };

  const handleSubmitAccion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formAccion.moduloId) {
      toast.error('Selecciona el módulo al que pertenece la acción.');
      return;
    }
    if (!normalizarCodigo(formAccion.accion)) {
      toast.error('Indica el nombre o código de la acción (ej: APROBAR, EXPORTAR).');
      return;
    }
    crearAccionMutation.mutate(formAccion);
  };

  // Mutación: Eliminar Rol
  const eliminarRolMutation = useMutation({
    mutationFn: (id: number) => sistemaApi.eliminarRol(id),
    onSuccess: () => {
      toast.success('Rol eliminado exitosamente');
      queryClient.invalidateQueries({ queryKey: ['roles-sistema'] });
      queryClient.invalidateQueries({ queryKey: ['roles-sistema-activos'] });
      queryClient.invalidateQueries({ queryKey: ['permisos-matriz'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al eliminar rol');
    },
  });

  // Handlers para el CRUD de Roles
  const abrirModalCrearRol = () => {
    setRolEditarId(null);
    setFormRol({
      codigo: '',
      nombre: '',
      descripcion: '',
      activo: true,
    });
    setModalRolAbierto(true);
  };

  const abrirModalEditarRol = (rol: RolDto) => {
    setRolEditarId(rol.id);
    setFormRol({
      codigo: rol.codigo,
      nombre: rol.nombre,
      descripcion: rol.descripcion || '',
      activo: rol.activo !== false,
    });
    setModalRolAbierto(true);
  };

  const cerrarModalRol = () => {
    setModalRolAbierto(false);
    setRolEditarId(null);
  };

  const handleEliminarRol = (rol: RolDto) => {
    const rolesCore = ['ADMIN', 'SUPERADMIN', 'SUPER_ADMIN', 'CHOFER'];
    if (rolesCore.includes(rol.codigo.toUpperCase())) {
      Swal.fire({
        icon: 'warning',
        title: 'Rol protegido',
        text: `El rol "${rol.codigo}" es vital para el funcionamiento del sistema y no puede ser eliminado.`,
      });
      return;
    }

    if ((rol.usuariosCount || 0) > 0) {
      Swal.fire({
        icon: 'error',
        title: 'No se puede eliminar',
        text: `El rol "${rol.nombre}" tiene ${rol.usuariosCount} usuario(s) asignado(s). Debe reasignar los usuarios antes de eliminarlo.`,
      });
      return;
    }

    Swal.fire({
      title: `¿Eliminar rol ${rol.nombre}?`,
      text: 'Esta acción eliminará también sus permisos asignados y no se puede deshacer.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#ef4444',
      cancelButtonColor: '#64748b',
      confirmButtonText: 'Sí, eliminar',
      cancelButtonText: 'Cancelar',
    }).then((res) => {
      if (res.isConfirmed) {
        eliminarRolMutation.mutate(rol.id);
      }
    });
  };

  const handleSubmitRol = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formRol.codigo.trim() || !formRol.nombre.trim()) {
      toast.error('El código y el nombre del rol son obligatorios');
      return;
    }
    guardarRolMutation.mutate({
      ...formRol,
      codigo: formRol.codigo.trim().toUpperCase(),
    });
  };

  // Helper para renderizar checkbox de una acción estándar
  const renderCheckboxAccion = (permiso?: PermisoRbacDto) => {
    if (!permiso) {
      return (
        <span style={{ color: '#cbd5e1', fontSize: '13px', fontWeight: 700 }} title="Acción no definida para este módulo">
          —
        </span>
      );
    }

    const checked = esRolPrivilegiado || permisosConcedidosSet.has(permiso.id);
    const disabled = esRolPrivilegiado || !rolSeleccionado;

    return (
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        title={`${permiso.nombre} (${permiso.codigo})`}
        onChange={(e) => {
          if (!rolSeleccionado) return;
          toggleMutation.mutate({
            rolId: rolSeleccionado.id,
            permisoId: permiso.id,
            concedido: e.target.checked,
          });
        }}
        style={{
          width: '18px',
          height: '18px',
          cursor: disabled ? 'not-allowed' : 'pointer',
          accentColor: '#2563eb',
        }}
      />
    );
  };

  // Columnas de la tabla de Roles (DataTable - Regla Maestra 2)
  const columnsRoles: ColumnDef<RolDto>[] = [
    {
      header: 'CÓDIGO',
      accessorKey: 'codigo',
      sortable: true,
      cell: (row) => (
        <span
          style={{
            fontFamily: 'monospace',
            fontWeight: 800,
            fontSize: '12.5px',
            color: '#1e40af',
            background: '#eff6ff',
            padding: '3px 8px',
            borderRadius: '6px',
            border: '1px solid #bfdbfe',
          }}
        >
          {row.codigo}
        </span>
      ),
    },
    {
      header: 'NOMBRE DEL ROL',
      accessorKey: 'nombre',
      sortable: true,
      cell: (row) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <i
            className={`fa-solid ${
              row.codigo === 'SUPERADMIN'
                ? 'fa-crown text-amber-500'
                : row.codigo === 'ADMIN'
                ? 'fa-user-shield text-blue-600'
                : 'fa-user-gear text-slate-500'
            }`}
          ></i>
          <span style={{ fontWeight: 700, color: '#0f172a' }}>{row.nombre}</span>
        </div>
      ),
    },
    {
      header: 'DESCRIPCIÓN',
      accessorKey: 'descripcion',
      cell: (row) => (
        <span style={{ color: '#64748b', fontSize: '12px' }}>{row.descripcion || 'Sin descripción'}</span>
      ),
    },
    {
      header: 'USUARIOS',
      accessorKey: 'usuariosCount',
      sortable: true,
      cell: (row) => (
        <span
          style={{
            fontWeight: 700,
            fontSize: '12px',
            color: (row.usuariosCount || 0) > 0 ? '#0f172a' : '#94a3b8',
            background: (row.usuariosCount || 0) > 0 ? '#f1f5f9' : '#fafafa',
            padding: '2px 8px',
            borderRadius: '12px',
            border: '1px solid #e2e8f0',
          }}
        >
          <i className="fa-regular fa-user" style={{ marginRight: '4px', fontSize: '10px' }}></i>
          {row.usuariosCount || 0} asignado(s)
        </span>
      ),
    },
    {
      header: 'ESTADO',
      accessorKey: 'activo',
      sortable: true,
      cell: (row) =>
        row.activo !== false ? (
          <span
            className="badge"
            style={{
              background: '#ecfdf5',
              color: '#059669',
              border: '1px solid #a7f3d0',
              fontWeight: 700,
            }}
          >
            <i className="fa-solid fa-check" style={{ marginRight: '4px' }}></i>
            Activo
          </span>
        ) : (
          <span
            className="badge"
            style={{
              background: '#fef2f2',
              color: '#dc2626',
              border: '1px solid #fecaca',
              fontWeight: 700,
            }}
          >
            Inactivo
          </span>
        ),
    },
    {
      header: 'ACCIONES',
      cell: (row) => {
        const esCore = ['SUPERADMIN', 'SUPER_ADMIN', 'ADMIN', 'CHOFER'].includes(row.codigo.toUpperCase());
        return (
          <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={() => {
                setRolActivoId(row.id);
                setTabActiva('matriz');
              }}
              className="btn btn-outline"
              title="Configurar permisos de este rol"
              style={{
                padding: '4px 10px',
                height: '30px',
                fontSize: '12px',
                fontWeight: 700,
                color: '#0284c7',
                borderColor: '#bae6fd',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <i className="fa-solid fa-key"></i> Permisos
            </button>
            <button
              type="button"
              onClick={() => abrirModalEditarRol(row)}
              className="btn btn-outline"
              title="Editar rol"
              style={{
                padding: '4px 10px',
                height: '30px',
                fontSize: '12px',
                fontWeight: 600,
                color: '#2563eb',
                borderColor: '#bfdbfe',
              }}
            >
              <i className="fa-solid fa-pen-to-square"></i>
            </button>
            {!esCore && (
              <button
                type="button"
                onClick={() => handleEliminarRol(row)}
                className="btn btn-outline"
                title="Eliminar rol"
                style={{
                  padding: '4px 10px',
                  height: '30px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#dc2626',
                  borderColor: '#fecaca',
                }}
              >
                <i className="fa-solid fa-trash-can"></i>
              </button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div style={{ paddingBottom: '40px' }}>
      {/* VISTA HEADER 1:1 */}
      <div className="view-header">
        <div>
          <h1 className="view-title">
            <i className="fa-solid fa-shield-halved" style={{ color: '#0284c7', marginRight: '8px' }}></i>
            Seguridad, Permisos & Perfiles
          </h1>
          <p className="view-subtitle">
            Control dinámico de roles y matriz de permisos por módulo desde base de datos
          </p>
        </div>

        <div className="view-actions" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          {puedeGestionarRoles && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={abrirModalCrearRol}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                fontWeight: 800,
                background: 'linear-gradient(135deg, #0284c7, #2563eb)',
                color: '#ffffff',
                border: 'none',
                boxShadow: '0 4px 12px rgba(37,99,235,0.3)',
              }}
            >
              <i className="fa-solid fa-plus"></i> Nuevo Rol
            </button>
          )}

          {puedeGestionarRoles && (
            <div ref={menuEstructuraRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setMenuEstructuraAbierto((v) => !v)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  fontWeight: 700,
                  background: '#ffffff',
                  color: '#0f172a',
                  borderColor: '#cbd5e1',
                }}
              >
                <i className="fa-solid fa-layer-group" style={{ color: '#0284c7' }}></i>
                Módulo / Acción
                <i className="fa-solid fa-chevron-down" style={{ fontSize: '10px', color: '#64748b' }}></i>
              </button>

              {menuEstructuraAbierto && (
                <div
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 'calc(100% + 6px)',
                    minWidth: '220px',
                    background: '#ffffff',
                    borderRadius: '12px',
                    border: '1px solid #e2e8f0',
                    boxShadow: '0 12px 28px -6px rgba(15, 23, 42, 0.18)',
                    padding: '6px',
                    zIndex: 50,
                  }}
                >
                  <button
                    type="button"
                    onClick={abrirModalCrearModulo}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      border: 'none',
                      background: 'transparent',
                      borderRadius: '8px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontSize: '13px',
                      fontWeight: 700,
                      color: '#0f172a',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = '#f1f5f9')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    <i className="fa-solid fa-cube" style={{ color: '#2563eb', width: '16px' }}></i>
                    <div>
                      <div>Nuevo Módulo</div>
                      <div style={{ fontSize: '11px', fontWeight: 500, color: '#64748b' }}>Con acciones base en 1 clic</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => abrirModalCrearAccion()}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      border: 'none',
                      background: 'transparent',
                      borderRadius: '8px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontSize: '13px',
                      fontWeight: 700,
                      color: '#0f172a',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = '#f1f5f9')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  >
                    <i className="fa-solid fa-bolt" style={{ color: '#d97706', width: '16px' }}></i>
                    <div>
                      <div>Nueva Acción / Permiso</div>
                      <div style={{ fontSize: '11px', fontWeight: 500, color: '#64748b' }}>Aprobar, exportar, anular...</div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="btn btn-outline"
            title="Recargar roles y matriz"
            onClick={() => {
              refetchRoles();
              refetchPermisos();
            }}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '38px', height: '38px', padding: 0 }}
          >
            <i className="fa-solid fa-arrows-rotate"></i>
          </button>
        </div>
      </div>

      {/* PESTAÑAS PRINCIPALES: MATRIZ vs GESTIÓN DE ROLES vs MÉTRICAS */}
      <div style={{ display: 'flex', gap: '12px', borderBottom: '1.5px solid #e2e8f0', marginBottom: '20px', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setTabActiva('matriz')}
          style={{
            padding: '12px 20px',
            fontSize: '14px',
            fontWeight: 800,
            cursor: 'pointer',
            border: 'none',
            background: 'none',
            borderBottom: tabActiva === 'matriz' ? '3px solid #2563eb' : '3px solid transparent',
            color: tabActiva === 'matriz' ? '#1d4ed8' : '#64748b',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            transition: 'all 0.2s',
          }}
        >
          <i className="fa-solid fa-table-cells"></i> Matriz de Permisos
        </button>

        {puedeGestionarRoles && (
          <button
            type="button"
            onClick={() => setTabActiva('roles')}
            style={{
              padding: '12px 20px',
              fontSize: '14px',
              fontWeight: 800,
              cursor: 'pointer',
              border: 'none',
              background: 'none',
              borderBottom: tabActiva === 'roles' ? '3px solid #2563eb' : '3px solid transparent',
              color: tabActiva === 'roles' ? '#1d4ed8' : '#64748b',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              transition: 'all 0.2s',
            }}
          >
            <i className="fa-solid fa-users-gear text-blue-600"></i> Gestión de Roles
            <span
              style={{
                fontSize: '11px',
                fontWeight: 800,
                color: '#1e40af',
                background: '#dbeafe',
                padding: '1px 7px',
                borderRadius: '999px',
              }}
            >
              {rolesDisponibles.length}
            </span>
          </button>
        )}

        {esAdmin && (
          <button
            type="button"
            onClick={() => setTabActiva('metricas')}
            style={{
              padding: '12px 20px',
              fontSize: '14px',
              fontWeight: 800,
              cursor: 'pointer',
              border: 'none',
              background: 'none',
              borderBottom: tabActiva === 'metricas' ? '3px solid #2563eb' : '3px solid transparent',
              color: tabActiva === 'metricas' ? '#1d4ed8' : '#64748b',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              transition: 'all 0.2s',
            }}
          >
            <i className="fa-solid fa-chart-column text-emerald-600"></i> Métricas Dashboard
          </button>
        )}
      </div>

      {/* CONTENIDO 1: MATRIZ DE PERMISOS */}
      {tabActiva === 'matriz' && (
        <>
          {/* SELECTOR DE ROL (PILLS 100% DINÁMICOS DESDE TB_ROLES) + BARRA DE FILTROS COMPACTA */}
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '14px',
              padding: '14px 16px',
              marginBottom: '16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {rolesDisponibles.map((rol) => {
                  const activo = rolSeleccionado?.id === rol.id;
                  const cod = String(rol.codigo || '').toUpperCase();
                  return (
                    <button
                      key={rol.id}
                      type="button"
                      onClick={() => setRolActivoId(rol.id)}
                      style={{
                        padding: '7px 14px',
                        borderRadius: '999px',
                        fontWeight: 800,
                        fontSize: '12.5px',
                        cursor: 'pointer',
                        border: activo ? 'none' : '1.5px solid #cbd5e1',
                        background: activo ? 'linear-gradient(135deg, #0284c7, #2563eb)' : '#ffffff',
                        color: activo ? '#ffffff' : '#475569',
                        boxShadow: activo ? '0 4px 10px rgba(37,99,235,0.28)' : 'none',
                        transition: 'all 0.15s',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                    >
                      <i
                        className={`fa-solid ${
                          cod === 'SUPERADMIN'
                            ? 'fa-crown'
                            : cod === 'ADMIN'
                            ? 'fa-user-shield'
                            : 'fa-user-gear'
                        }`}
                      ></i>
                      {rol.nombre || rol.codigo}
                    </button>
                  );
                })}
              </div>

              {rolSeleccionado && (
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 800,
                    color: '#0369a1',
                    background: '#f0f9ff',
                    border: '1px solid #bae6fd',
                    padding: '5px 12px',
                    borderRadius: '999px',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <i className="fa-solid fa-check-double" style={{ marginRight: '6px' }}></i>
                  {totalPermisosActivosRol} / {totalPermisosSistema} permisos activos
                </span>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', paddingTop: '10px', borderTop: '1px solid #f1f5f9' }}>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {(
                  [
                    { id: 'TODOS', label: `Todos (${modulosConPermisosBase.length})` },
                    { id: 'CON_ACCESO', label: 'Con acceso' },
                    { id: 'SIN_ACCESO', label: 'Sin acceso' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFiltroAcceso(f.id)}
                    style={{
                      padding: '5px 11px',
                      borderRadius: '8px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: filtroAcceso === f.id ? '1px solid #0f172a' : '1px solid #e2e8f0',
                      background: filtroAcceso === f.id ? '#0f172a' : '#f8fafc',
                      color: filtroAcceso === f.id ? '#ffffff' : '#475569',
                    }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ position: 'relative', minWidth: '240px' }}>
                  <i
                    className="fa-solid fa-magnifying-glass"
                    style={{
                      position: 'absolute',
                      left: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: '#94a3b8',
                      fontSize: '13px',
                    }}
                  ></i>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Filtrar módulo o acción..."
                    value={busquedaModulo}
                    onChange={(e) => setBusquedaModulo(e.target.value)}
                    style={{ width: '100%', height: '36px', paddingLeft: '34px', fontSize: '12.5px' }}
                  />
                </div>
                {(busquedaModulo || filtroAcceso !== 'TODOS') && (
                  <button
                    type="button"
                    onClick={() => {
                      setBusquedaModulo('');
                      setFiltroAcceso('TODOS');
                    }}
                    className="btn btn-outline"
                    style={{ height: '36px', padding: '0 12px', fontSize: '12px', fontWeight: 700 }}
                  >
                    <i className="fa-solid fa-rotate-left" style={{ marginRight: '5px' }}></i>
                    Limpiar
                  </button>
                )}
              </div>
            </div>
          </div>

          {esRolPrivilegiado && rolSeleccionado && (
            <div
              style={{
                marginBottom: '16px',
                padding: '12px 16px',
                borderRadius: '12px',
                background: '#eff6ff',
                border: '1px solid #bfdbfe',
                color: '#1e40af',
                fontSize: '13px',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <i className="fa-solid fa-circle-info"></i>
              <span>
                El rol <strong>{rolSeleccionado.nombre} ({rolSeleccionado.codigo})</strong> tiene acceso administrativo completo por defecto. Seleccione otro rol para personalizar permisos.
              </span>
            </div>
          )}

          {/* TABLA MATRIZ DINÁMICA */}
          <div className="content-card" style={{ padding: 0, overflow: 'hidden' }}>
            {cargandoMatriz || cargandoRoles ? (
              <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>
                <i className="fa-solid fa-spinner fa-spin mr-2"></i> Cargando matriz de seguridad desde base de datos...
              </div>
            ) : modulosConPermisos.length === 0 ? (
              <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>
                No se encontraron módulos o permisos coincidentes.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="modern-table">
                  <thead>
                    <tr>
                      <th>Módulo del Sistema</th>
                      <th style={{ textAlign: 'center', width: '95px' }}>Puede Ver</th>
                      <th style={{ textAlign: 'center', width: '105px' }}>Puede Crear</th>
                      <th style={{ textAlign: 'center', width: '105px' }}>Puede Editar</th>
                      <th style={{ textAlign: 'center', width: '115px' }}>Puede Eliminar</th>
                      <th style={{ minWidth: '210px' }}>Otras Acciones</th>
                      <th style={{ textAlign: 'center', width: '110px' }}>Módulo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {modulosConPermisos.map(
                      ({ modulo, todosPermisos, permVer, permCrear, permEditar, permEliminar, otrasAcciones }) => {
                        const todosMarcados =
                          esRolPrivilegiado ||
                          (todosPermisos.length > 0 && todosPermisos.every((p) => permisosConcedidosSet.has(p.id)));

                        return (
                          <tr key={modulo.id}>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div
                                  style={{
                                    width: '32px',
                                    height: '32px',
                                    borderRadius: '8px',
                                    background: '#eff6ff',
                                    color: '#2563eb',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    fontSize: '13px',
                                    flexShrink: 0,
                                  }}
                                >
                                  <i className={`fa-solid ${modulo.icono || 'fa-cube'}`}></i>
                                </div>
                                <div>
                                  <div style={{ fontWeight: 800, color: '#0f172a' }}>{modulo.nombre}</div>
                                  <div style={{ fontSize: '11px', color: '#64748b', fontFamily: 'monospace' }}>
                                    COD: {modulo.codigo}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td style={{ textAlign: 'center' }}>{renderCheckboxAccion(permVer)}</td>
                            <td style={{ textAlign: 'center' }}>{renderCheckboxAccion(permCrear)}</td>
                            <td style={{ textAlign: 'center' }}>{renderCheckboxAccion(permEditar)}</td>
                            <td style={{ textAlign: 'center' }}>{renderCheckboxAccion(permEliminar)}</td>

                            <td>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                                {otrasAcciones.map((p) => {
                                  const activo = esRolPrivilegiado || permisosConcedidosSet.has(p.id);
                                  return (
                                    <label
                                      key={p.id}
                                      title={`${p.nombre} (${p.codigo})`}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px',
                                        padding: '3px 8px',
                                        borderRadius: '8px',
                                        fontSize: '11.5px',
                                        fontWeight: 700,
                                        cursor: esRolPrivilegiado ? 'not-allowed' : 'pointer',
                                        background: activo ? '#dbeafe' : '#f1f5f9',
                                        color: activo ? '#1d4ed8' : '#475569',
                                        border: activo ? '1px solid #93c5fd' : '1px solid #e2e8f0',
                                      }}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={activo}
                                        disabled={esRolPrivilegiado || !rolSeleccionado}
                                        onChange={(e) => {
                                          if (!rolSeleccionado) return;
                                          toggleMutation.mutate({
                                            rolId: rolSeleccionado.id,
                                            permisoId: p.id,
                                            concedido: e.target.checked,
                                          });
                                        }}
                                        style={{ width: '13px', height: '13px', accentColor: '#2563eb' }}
                                      />
                                      <span>{p.nombre || p.accion}</span>
                                    </label>
                                  );
                                })}
                                {puedeGestionarRoles && (
                                  <button
                                    type="button"
                                    onClick={() => abrirModalCrearAccion(modulo.id)}
                                    title={`Agregar nueva acción en ${modulo.nombre}`}
                                    style={{
                                      padding: '3px 8px',
                                      borderRadius: '8px',
                                      border: '1px dashed #cbd5e1',
                                      background: '#ffffff',
                                      color: '#64748b',
                                      fontSize: '11px',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                    }}
                                  >
                                    <i className="fa-solid fa-plus" style={{ fontSize: '9px' }}></i>
                                    Acción
                                  </button>
                                )}
                                {otrasAcciones.length === 0 && !puedeGestionarRoles && (
                                  <span style={{ color: '#cbd5e1', fontSize: '12px' }}>—</span>
                                )}
                              </div>
                            </td>

                            <td style={{ textAlign: 'center' }}>
                              {todosPermisos.length === 0 ? (
                                <span style={{ fontSize: '11px', color: '#94a3b8', fontStyle: 'italic' }}>Sin acciones</span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={esRolPrivilegiado || guardarBloqueMutation.isPending}
                                  onClick={() => handleToggleModuloCompleto(todosPermisos, !todosMarcados)}
                                  className="btn btn-outline"
                                  style={{
                                    padding: '3px 9px',
                                    height: '28px',
                                    fontSize: '11px',
                                    fontWeight: 700,
                                    color: todosMarcados ? '#dc2626' : '#059669',
                                    borderColor: todosMarcados ? '#fecaca' : '#a7f3d0',
                                    opacity: esRolPrivilegiado ? 0.45 : 1,
                                    cursor: esRolPrivilegiado ? 'not-allowed' : 'pointer',
                                  }}
                                >
                                  {todosMarcados ? 'Quitar todo' : 'Marcar todo'}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      }
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* CONTENIDO 2: GESTIÓN DE ROLES CRUD (DataTable - Regla Maestra 2) */}
      {tabActiva === 'roles' && puedeGestionarRoles && (
        <div>
          <DataTable
            data={rolesDisponibles}
            columns={columnsRoles}
            isLoading={cargandoRoles}
            searchPlaceholder="Buscar rol por código, nombre o descripción..."
            exportFileName="Catalogo_Roles_Sistema"
          />
        </div>
      )}

      {/* CONTENIDO 3: CONFIGURACIÓN DE MÉTRICAS DEL DASHBOARD (TB_DASHBOARD_WIDGETS) */}
      {tabActiva === 'metricas' && esAdmin && (
        <div className="content-card" style={{ padding: '22px' }}>
          <div style={{ marginBottom: '18px', paddingBottom: '14px', borderBottom: '1px solid var(--border-color)' }}>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <i className="fa-solid fa-sliders text-blue-600"></i>
              <span>Visibilidad de Bloques en el Dashboard</span>
            </h3>
            <p style={{ margin: '6px 0 0 0', fontSize: '13px', color: '#64748b' }}>
              Activa o desactiva las secciones configuradas en base de datos para el Tablero Principal. Los cambios se aplican al instante.
            </p>
          </div>

          {cargandoWidgets ? (
            <div style={{ padding: '32px', textAlign: 'center', color: '#64748b' }}>
              <i className="fa-solid fa-spinner fa-spin mr-2"></i> Cargando configuración de métricas...
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {widgetsDashboard
                .filter((w) => String(w.tipoWidget || '').toUpperCase() === 'SECCION_METRICAS')
                .map((w) => {
                  const activo = w.activo !== false;
                  const info = {
                    titulo: w.titulo || w.codigo,
                    subtitulo: w.subtitulo || w.descripcion || '',
                  };

                  return (
                    <div
                      key={w.id}
                      onClick={() => !toggleWidgetMutation.isPending && toggleWidgetMutation.mutate({ id: w.id, activo: !activo })}
                      style={{
                        border: activo ? '1.5px solid #10b981' : '1.5px solid #cbd5e1',
                        background: activo ? '#f0fdf4' : '#f8fafc',
                        borderRadius: '14px',
                        padding: '16px 18px',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: '10px',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                        boxSizing: 'border-box',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                          <div
                            style={{
                              width: '40px',
                              height: '40px',
                              borderRadius: '10px',
                              background: activo ? '#dcfce7' : '#e2e8f0',
                              color: activo ? '#15803d' : '#64748b',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: '16px',
                              flexShrink: 0,
                            }}
                          >
                            <i className={`fa-solid ${w.icono || 'fa-chart-pie'}`}></i>
                          </div>
                          <div style={{ fontWeight: 800, fontSize: '14px', color: '#0f172a', lineHeight: 1.3 }}>
                            {info.titulo}
                          </div>
                        </div>

                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '5px 11px',
                            borderRadius: '999px',
                            fontSize: '11px',
                            fontWeight: 800,
                            letterSpacing: '0.03em',
                            background: activo ? '#10b981' : '#e2e8f0',
                            color: activo ? '#ffffff' : '#475569',
                            flexShrink: 0,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <i className={`fa-solid ${activo ? 'fa-eye' : 'fa-eye-slash'}`}></i>
                          {activo ? 'Visible' : 'Oculto'}
                        </span>
                      </div>

                      {info.subtitulo && (
                        <p style={{ margin: 0, fontSize: '12.5px', color: '#475569', lineHeight: 1.45, paddingLeft: '52px' }}>
                          {info.subtitulo}
                        </p>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: CREAR / EDITAR ROL (PORTAL UNIFICADO) */}
      {modalRolAbierto &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              padding: '20px',
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '520px',
                background: '#ffffff',
                borderRadius: '16px',
                boxShadow: '0 25px 50px -12px rgba(0,0,0,0.35)',
              }}
            >
              {/* Header Oscuro Unificado */}
              <div
                style={{
                  padding: '18px 22px',
                  background: 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)',
                  borderRadius: '16px 16px 0 0',
                  borderBottom: '1px solid rgba(255,255,255,0.1)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '10px',
                      background: 'rgba(56, 189, 248, 0.2)',
                      color: '#38bdf8',
                      border: '1px solid rgba(56, 189, 248, 0.35)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '16px',
                    }}
                  >
                    <i className="fa-solid fa-user-shield"></i>
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#ffffff' }}>
                      {rolEditarId ? 'Editar Perfil / Rol' : 'Crear Nuevo Rol'}
                    </h3>
                    <p style={{ margin: '2px 0 0 0', fontSize: '11.5px', color: '#94a3b8' }}>
                      Se reflejará automáticamente en la Matriz y en Usuarios
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={cerrarModalRol}
                  title="Cerrar"
                  style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '10px',
                    background: 'rgba(255, 255, 255, 0.12)',
                    border: '1px solid rgba(255, 255, 255, 0.22)',
                    color: '#ffffff',
                    fontSize: '18px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              <form onSubmit={handleSubmitRol} style={{ padding: '20px 22px' }}>
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    Nombre Descriptivo del Rol <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <input
                    type="text"
                    value={formRol.nombre}
                    onChange={(e) => {
                      const nombre = e.target.value;
                      setFormRol((prev) => ({
                        ...prev,
                        nombre,
                        codigo: rolEditarId ? prev.codigo : normalizarCodigo(nombre),
                      }));
                    }}
                    placeholder="Ej: Encargado de Taller / Auditor"
                    className="form-input"
                    style={{ width: '100%', height: '40px', fontWeight: 600 }}
                    required
                  />
                </div>

                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    Código del Rol <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <input
                    type="text"
                    value={formRol.codigo}
                    disabled={Boolean(rolEditarId)}
                    onChange={(e) => setFormRol({ ...formRol, codigo: normalizarCodigo(e.target.value) })}
                    placeholder="Ej: TALLER, AUDITOR"
                    className="form-input"
                    style={{
                      width: '100%',
                      height: '40px',
                      fontFamily: 'monospace',
                      fontWeight: 800,
                      textTransform: 'uppercase',
                      background: rolEditarId ? '#f1f5f9' : '#ffffff',
                      cursor: rolEditarId ? 'not-allowed' : 'text',
                    }}
                    required
                  />
                </div>

                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    Descripción (Opcional)
                  </label>
                  <textarea
                    value={formRol.descripcion}
                    onChange={(e) => setFormRol({ ...formRol, descripcion: e.target.value })}
                    placeholder="Alcance y funciones de este rol..."
                    className="form-input"
                    rows={2}
                    style={{ width: '100%', padding: '8px 12px', resize: 'vertical' }}
                  />
                </div>

                <div style={{ marginBottom: '18px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <input
                    type="checkbox"
                    id="chkRolActivo"
                    checked={formRol.activo}
                    onChange={(e) => setFormRol({ ...formRol, activo: e.target.checked })}
                    style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#2563eb' }}
                  />
                  <label htmlFor="chkRolActivo" style={{ fontSize: '12.5px', fontWeight: 600, color: '#334155', cursor: 'pointer' }}>
                    Rol Activo (habilitado para asignar a usuarios)
                  </label>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', paddingTop: '14px', borderTop: '1px solid #f1f5f9' }}>
                  <button
                    type="button"
                    onClick={cerrarModalRol}
                    className="btn btn-outline"
                    style={{ height: '38px', padding: '0 16px', fontWeight: 600 }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={guardarRolMutation.isPending}
                    className="btn btn-primary"
                    style={{
                      height: '38px',
                      padding: '0 20px',
                      fontWeight: 800,
                      background: 'linear-gradient(135deg, #0284c7, #2563eb)',
                      color: '#ffffff',
                      border: 'none',
                    }}
                  >
                    {guardarRolMutation.isPending ? 'Guardando...' : rolEditarId ? 'Guardar Cambios' : 'Crear Rol'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 2: CREAR NUEVO MÓDULO (PORTAL UNIFICADO) */}
      {modalModuloAbierto &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              padding: '20px',
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '500px',
                background: '#ffffff',
                borderRadius: '16px',
                boxShadow: '0 25px 50px -12px rgba(0,0,0,0.35)',
              }}
            >
              <div
                style={{
                  padding: '18px 22px',
                  background: 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)',
                  borderRadius: '16px 16px 0 0',
                  borderBottom: '1px solid rgba(255,255,255,0.1)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '10px',
                      background: 'rgba(37, 99, 235, 0.25)',
                      color: '#60a5fa',
                      border: '1px solid rgba(96, 165, 250, 0.35)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '16px',
                    }}
                  >
                    <i className="fa-solid fa-cube"></i>
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#ffffff' }}>
                      Nuevo Módulo del Sistema
                    </h3>
                    <p style={{ margin: '2px 0 0 0', fontSize: '11.5px', color: '#94a3b8' }}>
                      Aparecerá al instante en la Matriz de Permisos
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalModuloAbierto(false)}
                  title="Cerrar"
                  style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '10px',
                    background: 'rgba(255, 255, 255, 0.12)',
                    border: '1px solid rgba(255, 255, 255, 0.22)',
                    color: '#ffffff',
                    fontSize: '18px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              <form onSubmit={handleSubmitModulo} style={{ padding: '20px 22px' }}>
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    Nombre del Módulo <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <input
                    type="text"
                    value={formModulo.nombre}
                    onChange={(e) => {
                      const nombre = e.target.value;
                      setFormModulo((prev) => ({
                        ...prev,
                        nombre,
                        codigo: codigoModuloManual ? prev.codigo : normalizarCodigo(nombre),
                      }));
                    }}
                    placeholder="Ej: Inventario de Quesos"
                    className="form-input"
                    style={{ width: '100%', height: '40px', fontWeight: 600 }}
                    required
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '12px', marginBottom: '14px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                      Código <span style={{ color: '#ef4444' }}>*</span>
                    </label>
                    <input
                      type="text"
                      value={formModulo.codigo}
                      onChange={(e) => {
                        setCodigoModuloManual(true);
                        setFormModulo({ ...formModulo, codigo: normalizarCodigo(e.target.value) });
                      }}
                      placeholder="INVENTARIO_QUESOS"
                      className="form-input"
                      style={{ width: '100%', height: '40px', fontFamily: 'monospace', fontWeight: 800 }}
                      required
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                      Ícono FontAwesome
                    </label>
                    <input
                      type="text"
                      value={formModulo.icono}
                      onChange={(e) => setFormModulo({ ...formModulo, icono: e.target.value })}
                      placeholder="fa-cube"
                      className="form-input"
                      style={{ width: '100%', height: '40px', fontFamily: 'monospace' }}
                    />
                  </div>
                </div>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '12px 14px',
                    borderRadius: '10px',
                    background: '#f0fdf4',
                    border: '1px solid #bbf7d0',
                    marginBottom: '18px',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={formModulo.crearAccionesBase}
                    onChange={(e) => setFormModulo({ ...formModulo, crearAccionesBase: e.target.checked })}
                    style={{ width: '16px', height: '16px', accentColor: '#16a34a' }}
                  />
                  <div style={{ fontSize: '12.5px', color: '#166534' }}>
                    <strong>Crear automáticamente las 4 acciones base</strong>
                    <div style={{ fontSize: '11px', color: '#15803d' }}>VER, CREAR, EDITAR y ELIMINAR listas para asignar</div>
                  </div>
                </label>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', paddingTop: '14px', borderTop: '1px solid #f1f5f9' }}>
                  <button
                    type="button"
                    onClick={() => setModalModuloAbierto(false)}
                    className="btn btn-outline"
                    style={{ height: '38px', padding: '0 16px', fontWeight: 600 }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={crearModuloMutation.isPending}
                    className="btn btn-primary"
                    style={{
                      height: '38px',
                      padding: '0 20px',
                      fontWeight: 800,
                      background: 'linear-gradient(135deg, #0284c7, #2563eb)',
                      color: '#ffffff',
                      border: 'none',
                    }}
                  >
                    {crearModuloMutation.isPending ? 'Creando...' : 'Crear Módulo'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 3: CREAR NUEVA ACCIÓN / PERMISO (PORTAL UNIFICADO) */}
      {modalAccionAbierto &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              padding: '20px',
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '520px',
                background: '#ffffff',
                borderRadius: '16px',
                boxShadow: '0 25px 50px -12px rgba(0,0,0,0.35)',
              }}
            >
              <div
                style={{
                  padding: '18px 22px',
                  background: 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)',
                  borderRadius: '16px 16px 0 0',
                  borderBottom: '1px solid rgba(255,255,255,0.1)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '10px',
                      background: 'rgba(245, 158, 11, 0.25)',
                      color: '#fbbf24',
                      border: '1px solid rgba(251, 191, 36, 0.35)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '16px',
                    }}
                  >
                    <i className="fa-solid fa-bolt"></i>
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#ffffff' }}>
                      Nueva Acción / Permiso
                    </h3>
                    <p style={{ margin: '2px 0 0 0', fontSize: '11.5px', color: '#94a3b8' }}>
                      Se habilitará en la Matriz para todos los roles al instante
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalAccionAbierto(false)}
                  title="Cerrar"
                  style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '10px',
                    background: 'rgba(255, 255, 255, 0.12)',
                    border: '1px solid rgba(255, 255, 255, 0.22)',
                    color: '#ffffff',
                    fontSize: '18px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>

              <form onSubmit={handleSubmitAccion} style={{ padding: '20px 22px' }}>
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    Módulo <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <SearchableSelect
                    value={formAccion.moduloId ? String(formAccion.moduloId) : ''}
                    onChange={(val) => {
                      const nextId = Number(val || 0);
                      const mod = (matrizData?.modulos || []).find((m) => m.id === nextId);
                      setFormAccion((prev) => ({
                        ...prev,
                        moduloId: nextId,
                        codigo:
                          codigoAccionManual || !prev.accion
                            ? prev.codigo
                            : normalizarCodigo(`${mod?.codigo || 'MOD'}_${prev.accion}`),
                      }));
                    }}
                    options={opcionesModulosSelect}
                    placeholder="Selecciona el módulo..."
                  />
                </div>

                {/* Sugerencias rápidas 1-clic */}
                <div style={{ marginBottom: '12px' }}>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#64748b', marginBottom: '6px' }}>
                    Acciones frecuentes (1 clic) o escribe una personalizada:
                  </label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {SUGERENCIAS_ACCIONES.map((acc) => {
                      const activa = formAccion.accion.toUpperCase() === acc;
                      return (
                        <button
                          key={acc}
                          type="button"
                          onClick={() => {
                            const mod = (matrizData?.modulos || []).find((m) => m.id === formAccion.moduloId);
                            setCodigoAccionManual(false);
                            setFormAccion((prev) => ({
                              ...prev,
                              accion: acc,
                              nombre: `${acc.charAt(0) + acc.slice(1).toLowerCase()} ${mod?.nombre || ''}`.trim(),
                              codigo: normalizarCodigo(`${mod?.codigo || 'MOD'}_${acc}`),
                            }));
                          }}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '999px',
                            fontSize: '11px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: activa ? '1px solid #2563eb' : '1px solid #cbd5e1',
                            background: activa ? '#dbeafe' : '#f8fafc',
                            color: activa ? '#1d4ed8' : '#475569',
                          }}
                        >
                          {acc}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: '12px', marginBottom: '14px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                      Acción <span style={{ color: '#ef4444' }}>*</span>
                    </label>
                    <input
                      type="text"
                      value={formAccion.accion}
                      onChange={(e) => {
                        const acc = normalizarCodigo(e.target.value);
                        const mod = (matrizData?.modulos || []).find((m) => m.id === formAccion.moduloId);
                        setFormAccion((prev) => ({
                          ...prev,
                          accion: acc,
                          codigo: codigoAccionManual ? prev.codigo : normalizarCodigo(`${mod?.codigo || 'MOD'}_${acc}`),
                        }));
                      }}
                      placeholder="Ej: APROBAR"
                      className="form-input"
                      style={{ width: '100%', height: '40px', fontFamily: 'monospace', fontWeight: 800 }}
                      required
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                      Etiqueta Visible <span style={{ color: '#ef4444' }}>*</span>
                    </label>
                    <input
                      type="text"
                      value={formAccion.nombre}
                      onChange={(e) => setFormAccion({ ...formAccion, nombre: e.target.value })}
                      placeholder="Ej: Aprobar Liquidación"
                      className="form-input"
                      style={{ width: '100%', height: '40px', fontWeight: 600 }}
                      required
                    />
                  </div>
                </div>

                <div style={{ marginBottom: '18px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    Código Único del Permiso
                  </label>
                  <input
                    type="text"
                    value={formAccion.codigo}
                    onChange={(e) => {
                      setCodigoAccionManual(true);
                      setFormAccion({ ...formAccion, codigo: normalizarCodigo(e.target.value) });
                    }}
                    placeholder="MODULO_ACCION"
                    className="form-input"
                    style={{ width: '100%', height: '38px', fontFamily: 'monospace', fontWeight: 700, background: '#f8fafc' }}
                    required
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', paddingTop: '14px', borderTop: '1px solid #f1f5f9' }}>
                  <button
                    type="button"
                    onClick={() => setModalAccionAbierto(false)}
                    className="btn btn-outline"
                    style={{ height: '38px', padding: '0 16px', fontWeight: 600 }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={crearAccionMutation.isPending}
                    className="btn btn-primary"
                    style={{
                      height: '38px',
                      padding: '0 20px',
                      fontWeight: 800,
                      background: 'linear-gradient(135deg, #d97706, #b45309)',
                      color: '#ffffff',
                      border: 'none',
                    }}
                  >
                    {crearAccionMutation.isPending ? 'Guardando...' : 'Crear Acción'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default PermisosPage;
