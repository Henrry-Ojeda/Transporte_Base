import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authApi } from '@/api/auth.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import { formatFechaLocalYMD, getHoyLocalYMD } from '@/utils/fechaLocal';
import type { UsuarioDto } from '@/types';

interface HistorialAccesosPanelProps {
  usuarios: UsuarioDto[];
}

const restarDiasYMD = (dias: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - dias);
  return formatFechaLocalYMD(d);
};

const formatFechaHora = (iso?: string | null): string => {
  if (!iso) return '—';
  const raw = String(iso).trim();
  const d = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T'));
  if (isNaN(d.getTime())) return raw;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  let hh = d.getHours();
  const ampm = hh >= 12 ? 'p.m.' : 'a.m.';
  hh = hh % 12 || 12;
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${String(hh).padStart(2, '0')}:${mi} ${ampm}`;
};

const PLATAFORMA_META: Record<string, { label: string; icon: string; bg: string; color: string; border: string }> = {
  EXPO_ANDROID: {
    label: 'App Android (Expo)',
    icon: 'fa-brands fa-android',
    bg: '#ecfdf5',
    color: '#047857',
    border: '#a7f3d0',
  },
  PWA_MOVIL: {
    label: 'PWA Móvil',
    icon: 'fa-solid fa-mobile-screen-button',
    bg: '#eff6ff',
    color: '#1d4ed8',
    border: '#bfdbfe',
  },
  WEB: {
    label: 'Sistema Web',
    icon: 'fa-solid fa-desktop',
    bg: '#f5f3ff',
    color: '#6d28d9',
    border: '#ddd6fe',
  },
};

const EVENTO_META: Record<string, { label: string; bg: string; color: string }> = {
  APERTURA_APP: { label: 'Apertura App', bg: '#f1f5f9', color: '#334155' },
  REANUDACION: { label: 'Reanudación', bg: '#fef3c7', color: '#92400e' },
  LOGIN: { label: 'Inicio de Sesión', bg: '#dcfce7', color: '#166534' },
};

const renderPlataformaBadge = (plataforma?: string | null) => {
  const key = String(plataforma || 'WEB').toUpperCase();
  const meta = PLATAFORMA_META[key] || {
    label: key,
    icon: 'fa-solid fa-globe',
    bg: '#f1f5f9',
    color: '#334155',
    border: '#e2e8f0',
  };
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        padding: '3px 9px',
        borderRadius: '999px',
        fontSize: '11.5px',
        fontWeight: 700,
        background: meta.bg,
        color: meta.color,
        border: `1px solid ${meta.border}`,
        whiteSpace: 'nowrap',
      }}
    >
      <i className={meta.icon} />
      {meta.label}
    </span>
  );
};

export const HistorialAccesosPanel: React.FC<HistorialAccesosPanelProps> = ({ usuarios }) => {
  const [fechaInicio, setFechaInicio] = useState<string>(() => restarDiasYMD(6));
  const [fechaFin, setFechaFin] = useState<string>(() => getHoyLocalYMD());
  const [usuarioIdFiltro, setUsuarioIdFiltro] = useState<string>('');
  const [plataformaFiltro, setPlataformaFiltro] = useState<string>('TODAS');
  const [vista, setVista] = useState<'RESUMEN' | 'DETALLE'>('RESUMEN');

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['accesos-app', fechaInicio, fechaFin, usuarioIdFiltro, plataformaFiltro],
    queryFn: () =>
      authApi.getAccesosApp({
        fechaInicio,
        fechaFin,
        usuarioId: usuarioIdFiltro ? Number(usuarioIdFiltro) : undefined,
        plataforma: plataformaFiltro !== 'TODAS' ? plataformaFiltro : undefined,
      }),
    staleTime: 30_000,
  });

  const kpis = data?.kpis ?? {
    totalIngresos: 0,
    usuariosActivos: 0,
    totalExpo: 0,
    totalPwa: 0,
    totalWeb: 0,
  };
  const resumenPorUsuario = data?.resumenPorUsuario ?? [];
  const detalle = data?.detalle ?? [];

  const opcionesUsuarios = useMemo(
    () => [
      { value: '', label: 'Todos los usuarios' },
      ...usuarios.map((u) => ({
        value: String(u.id),
        label: `${u.nombreCompleto || u.username || u.nombreUsuario || 'Usuario'} (@${u.username || u.nombreUsuario || ''}) — ${u.rol || ''}`,
      })),
    ],
    [usuarios]
  );

  const opcionesPlataformas = useMemo(
    () => [
      { value: 'TODAS', label: 'Todas las plataformas' },
      { value: 'EXPO_ANDROID', label: 'App Android (Expo)' },
      { value: 'PWA_MOVIL', label: 'PWA Móvil' },
      { value: 'WEB', label: 'Sistema Web' },
    ],
    []
  );

  const aplicarRangoRapido = (dias: number) => {
    setFechaInicio(restarDiasYMD(dias));
    setFechaFin(getHoyLocalYMD());
  };

  type ResumenRow = NonNullable<typeof data>['resumenPorUsuario'][number];
  type DetalleRow = NonNullable<typeof data>['detalle'][number];

  const columnasResumen: ColumnDef<ResumenRow>[] = useMemo(
    () => [
      {
        accessorKey: 'nombreCompleto',
        header: 'Usuario',
        sortable: true,
        cell: (r) => (
          <div>
            <div className="font-bold text-slate-800 text-xs sm:text-sm">{r.nombreCompleto || r.username}</div>
            <div className="text-[11px] text-slate-500">@{r.username}</div>
          </div>
        ),
      },
      {
        accessorKey: 'rol',
        header: 'Rol',
        sortable: true,
        cell: (r) => (
          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
            {r.rol || '—'}
          </span>
        ),
      },
      {
        accessorKey: 'totalIngresos',
        header: 'Total Ingresos',
        sortable: true,
        className: 'text-center',
        cell: (r) => (
          <span className="inline-flex items-center justify-center min-w-[36px] px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-blue-50 text-blue-700 border border-blue-200">
            {r.totalIngresos}
          </span>
        ),
      },
      {
        accessorKey: 'ingresosExpo',
        header: 'App Expo',
        sortable: true,
        className: 'text-center',
        cell: (r) => <span className="font-semibold text-emerald-700">{r.ingresosExpo}</span>,
      },
      {
        accessorKey: 'ingresosPwa',
        header: 'PWA Móvil',
        sortable: true,
        className: 'text-center',
        cell: (r) => <span className="font-semibold text-blue-700">{r.ingresosPwa}</span>,
      },
      {
        accessorKey: 'ingresosWeb',
        header: 'Web',
        sortable: true,
        className: 'text-center',
        cell: (r) => <span className="font-semibold text-violet-700">{r.ingresosWeb}</span>,
      },
      {
        accessorKey: 'diasActivos',
        header: 'Días Activos',
        sortable: true,
        className: 'text-center',
        cell: (r) => <span className="font-bold text-slate-700">{r.diasActivos}</span>,
      },
      {
        accessorKey: 'ultimaPlataforma',
        header: 'Última Plataforma',
        cell: (r) => renderPlataformaBadge(r.ultimaPlataforma),
      },
      {
        accessorKey: 'ultimaVersion',
        header: 'Versión App',
        cell: (r) => (
          <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
            {r.ultimaVersion || '—'}
          </span>
        ),
      },
      {
        accessorKey: 'ultimoIngreso',
        header: 'Último Ingreso',
        sortable: true,
        cell: (r) => <span className="text-xs font-medium text-slate-700 whitespace-nowrap">{formatFechaHora(r.ultimoIngreso)}</span>,
      },
    ],
    []
  );

  const columnasDetalle: ColumnDef<DetalleRow>[] = useMemo(
    () => [
      {
        accessorKey: 'fechaHoraServidor',
        header: 'Fecha y Hora',
        sortable: true,
        cell: (r) => <span className="text-xs font-semibold text-slate-800 whitespace-nowrap">{formatFechaHora(r.fechaHoraServidor)}</span>,
      },
      {
        accessorKey: 'nombreCompleto',
        header: 'Usuario',
        sortable: true,
        cell: (r) => (
          <div>
            <div className="font-bold text-slate-800 text-xs">{r.nombreCompleto || r.username}</div>
            <div className="text-[11px] text-slate-500">
              @{r.username} • {r.rol || '—'}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'plataforma',
        header: 'Plataforma',
        sortable: true,
        cell: (r) => renderPlataformaBadge(r.plataforma),
      },
      {
        accessorKey: 'tipoEvento',
        header: 'Tipo',
        sortable: true,
        cell: (r) => {
          const ev = EVENTO_META[String(r.tipoEvento || '').toUpperCase()] || {
            label: r.tipoEvento || 'Apertura',
            bg: '#f1f5f9',
            color: '#334155',
          };
          return (
            <span
              style={{
                padding: '2px 8px',
                borderRadius: '999px',
                fontSize: '11px',
                fontWeight: 700,
                background: ev.bg,
                color: ev.color,
                whiteSpace: 'nowrap',
              }}
            >
              {ev.label}
            </span>
          );
        },
      },
      {
        accessorKey: 'appVersion',
        header: 'Versión',
        cell: (r) => (
          <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
            {r.appVersion || '—'}
          </span>
        ),
      },
      {
        accessorKey: 'dispositivo',
        header: 'Dispositivo / Navegador',
        cell: (r) => <span className="text-xs text-slate-600">{r.dispositivo || '—'}</span>,
      },
    ],
    []
  );

  return (
    <div className="space-y-4">
      {/* Nota informativa */}
      <div className="flex items-start gap-3 p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 text-xs text-blue-900">
        <i className="fa-solid fa-circle-info text-blue-600 text-sm mt-0.5" />
        <div>
          <strong className="font-bold">Conteo automático de ingresos (sin cerrar sesión):</strong> Registra cada vez que un usuario abre la{' '}
          <strong>App Android (Expo)</strong>, la <strong>PWA Móvil</strong> o el <strong>Sistema Web</strong>. Para evitar ruido si el usuario cambia rápido entre WhatsApp y la app, las aperturas dentro de los mismos <strong>15 minutos</strong> se agrupan como 1 solo ingreso. Los ingresos sin señal en campo se guardan offline y suben con su hora real al reconectar.
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
            <i className="fa-solid fa-door-open text-blue-600" />
            Total Ingresos
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">{kpis.totalIngresos.toLocaleString()}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">En el rango consultado</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
            <i className="fa-solid fa-users text-emerald-600" />
            Usuarios Activos
          </div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1">{kpis.usuariosActivos.toLocaleString()}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Usuarios distintos que ingresaron</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
            <i className="fa-brands fa-android text-teal-600" />
            App Expo / PWA Móvil
          </div>
          <div className="text-2xl font-extrabold text-teal-700 mt-1">
            {kpis.totalExpo.toLocaleString()}{' '}
            <span className="text-sm font-bold text-blue-600">/ {kpis.totalPwa.toLocaleString()}</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Expo Android vs PWA Navegador</div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
            <i className="fa-solid fa-desktop text-violet-600" />
            Sistema Web
          </div>
          <div className="text-2xl font-extrabold text-violet-700 mt-1">{kpis.totalWeb.toLocaleString()}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Ingresos desde escritorio / oficina</div>
        </div>
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => aplicarRangoRapido(0)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 transition"
            >
              Hoy
            </button>
            <button
              type="button"
              onClick={() => aplicarRangoRapido(6)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 transition"
            >
              Últimos 7 días
            </button>
            <button
              type="button"
              onClick={() => aplicarRangoRapido(29)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 transition"
            >
              Últimos 30 días
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
              <button
                type="button"
                onClick={() => setVista('RESUMEN')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                  vista === 'RESUMEN' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-800'
                }`}
              >
                <i className="fa-solid fa-ranking-star mr-1.5" />
                Resumen por Usuario ({resumenPorUsuario.length})
              </button>
              <button
                type="button"
                onClick={() => setVista('DETALLE')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                  vista === 'DETALLE' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-800'
                }`}
              >
                <i className="fa-solid fa-clock-rotate-left mr-1.5" />
                Detalle Cronológico ({detalle.length})
              </button>
            </div>

            <button
              type="button"
              onClick={() => refetch()}
              disabled={isFetching}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              <i className={`fa-solid fa-arrows-rotate ${isFetching ? 'fa-spin' : ''}`} />
              Actualizar
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Desde</label>
            <input
              type="date"
              value={fechaInicio}
              onChange={(e) => setFechaInicio(e.target.value)}
              className="w-full px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Hasta</label>
            <input
              type="date"
              value={fechaFin}
              onChange={(e) => setFechaFin(e.target.value)}
              className="w-full px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Usuario</label>
            <SearchableSelect
              options={opcionesUsuarios}
              value={usuarioIdFiltro}
              onChange={(v) => setUsuarioIdFiltro(String(v || ''))}
              placeholder="Todos los usuarios..."
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Plataforma</label>
            <SearchableSelect
              options={opcionesPlataformas}
              value={plataformaFiltro}
              onChange={(v) => setPlataformaFiltro(String(v || 'TODAS'))}
              placeholder="Todas las plataformas..."
            />
          </div>
        </div>
      </div>

      {/* Tablas con <DataTable /> obligatorio */}
      {vista === 'RESUMEN' ? (
        <DataTable
          data={resumenPorUsuario}
          columns={columnasResumen}
          isLoading={isLoading}
          searchPlaceholder="Buscar usuario, rol o versión de app..."
          exportFileName={`resumen_accesos_${fechaInicio}_a_${fechaFin}`}
          searchFilter={(row, term) =>
            Boolean(
              row.nombreCompleto?.toLowerCase().includes(term) ||
                row.username?.toLowerCase().includes(term) ||
                row.rol?.toLowerCase().includes(term) ||
                row.ultimaVersion?.toLowerCase().includes(term) ||
                row.ultimaPlataforma?.toLowerCase().includes(term)
            )
          }
        />
      ) : (
        <DataTable
          data={detalle}
          columns={columnasDetalle}
          isLoading={isLoading}
          searchPlaceholder="Buscar por usuario, plataforma, versión o dispositivo..."
          exportFileName={`detalle_accesos_${fechaInicio}_a_${fechaFin}`}
          searchFilter={(row, term) =>
            Boolean(
              row.nombreCompleto?.toLowerCase().includes(term) ||
                row.username?.toLowerCase().includes(term) ||
                row.rol?.toLowerCase().includes(term) ||
                row.plataforma?.toLowerCase().includes(term) ||
                row.appVersion?.toLowerCase().includes(term) ||
                row.dispositivo?.toLowerCase().includes(term)
            )
          }
        />
      )}
    </div>
  );
};
