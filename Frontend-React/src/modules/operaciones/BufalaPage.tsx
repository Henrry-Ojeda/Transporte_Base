import { getHoyLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useEffect, useRef } from 'react';
import { Navigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import { operacionesApi } from '@/api/operaciones.api';
import { catalogosApi } from '@/api/catalogos.api';
import { finanzasApi } from '@/api/finanzas.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import type { CicloSemanalDto, FincaDto, CompaniaDto, ChoferDto } from '@/types';
import { useAuthStore } from '@/stores/authStore';

export const BufalaPage: React.FC = () => {
  const hasBufala = useAuthStore(state => state.hasTenantModule('MOD_LECHE_BUFALA'));
  const [modoFiltro, setModoFiltro] = useState<'semana' | 'rango'>('semana');
  const [tipoServicio, setTipoServicio] = useState<'TODOS' | 'RUTA' | 'TRANSPORTE'>('TODOS');
  const [cicloId, setCicloId] = useState<number | undefined>(undefined);
  const [fechaDesde, setFechaDesde] = useState<string>(
    new Date(Date.now() - 14 * 86400000).toISOString().split('T')[0]
  );
  const [fechaHasta, setFechaHasta] = useState<string>(getHoyLocalYMD());
  const [fincaFiltro, setFincaFiltro] = useState<string>('');
  const [companiaFiltro, setCompaniaFiltro] = useState<string>('');
  const [choferFiltro, setChoferFiltro] = useState<string>('');

  // Queries
  const { data: ciclos = [] } = useQuery<CicloSemanalDto[]>({
    queryKey: ['ciclos-semanales'],
    queryFn: () => finanzasApi.getCiclos(),
    enabled: hasBufala,
  });

  const cicloInicializadoRef = useRef(false);
  // Preseleccionar la semana activa solo al cargar inicialmente
  useEffect(() => {
    if (!cicloInicializadoRef.current && ciclos.length > 0) {
      cicloInicializadoRef.current = true;
      const activo =
        ciclos.find(
          (c) =>
            c.estado?.toUpperCase() === 'ABIERTO' ||
            c.estado?.toUpperCase() === 'ACTIVO' ||
            (c as any).Estado === 'ABIERTO' ||
            (c as any).Estado === 'ACTIVO'
        ) || ciclos[0];
      if (activo?.id) setCicloId(activo.id);
    }
  }, [ciclos]);

  const hayFiltrosExtra = Boolean(fincaFiltro || companiaFiltro || choferFiltro || tipoServicio !== 'TODOS');
  const limpiarFiltros = () => {
    setFincaFiltro('');
    setCompaniaFiltro('');
    setChoferFiltro('');
    setTipoServicio('TODOS');
  };

  const { data: fincas = [] } = useQuery<FincaDto[]>({
    queryKey: ['fincas-bufala'],
    queryFn: () => catalogosApi.getFincas(true),
    enabled: hasBufala,
  });

  const { data: companias = [] } = useQuery<CompaniaDto[]>({
    queryKey: ['companias'],
    queryFn: () => catalogosApi.getCompanias(false),
    enabled: hasBufala,
  });

  const { data: choferes = [] } = useQuery<ChoferDto[]>({
    queryKey: ['choferes'],
    queryFn: () => catalogosApi.getChoferes(),
    enabled: hasBufala,
  });

  const { data: resumen, isLoading, refetch } = useQuery<any>({
    queryKey: [
      'trazabilidad-bufala',
      modoFiltro,
      fechaDesde,
      fechaHasta,
      cicloId,
      tipoServicio,
      fincaFiltro,
      companiaFiltro,
      choferFiltro,
    ],
    queryFn: () =>
      operacionesApi.getTrazabilidadBufala({
        fechaDesde: modoFiltro === 'rango' ? fechaDesde : undefined,
        fechaHasta: modoFiltro === 'rango' ? fechaHasta : undefined,
        cicloId: modoFiltro === 'semana' ? cicloId : undefined,
        fincaId: fincaFiltro ? Number(fincaFiltro) : undefined,
        companiaId: companiaFiltro ? Number(companiaFiltro) : undefined,
        usuarioId: choferFiltro ? Number(choferFiltro) : undefined,
        tipoServicio,
      }),
  });

  const registros: any[] = Array.isArray(resumen?.detalle ?? resumen?.Detalle)
    ? (resumen?.detalle ?? resumen?.Detalle)
    : [];

  // Métricas REALES desde ResumenTrazabilidadBufalaDto
  const totalLitrosFincas = Number(resumen?.totalLitrosFincas ?? resumen?.TotalLitrosFincas ?? 0);
  const litrosRuta = Number(resumen?.totalLitrosRuta ?? resumen?.TotalLitrosRuta ?? 0);
  const litrosTransporte = Number(resumen?.totalLitrosTransporte ?? resumen?.TotalLitrosTransporte ?? 0);
  const litrosTanques = Number(resumen?.totalLitrosTanques ?? resumen?.TotalLitrosTanques ?? 0);
  const litrosMezcladaConVaca = Number(resumen?.totalLitrosMezcladaConVaca ?? resumen?.TotalLitrosMezcladaConVaca ?? 0);
  const litrosCompanias = Number(resumen?.totalLitrosCompaniasDirectas ?? resumen?.TotalLitrosCompaniasDirectas ?? 0);
  const litrosCompaniasRuta = Number(resumen?.totalCompaniasDirectasRuta ?? resumen?.TotalCompaniasDirectasRuta ?? 0);
  const litrosCompaniasTrans = Number(resumen?.totalCompaniasDirectasTransporte ?? resumen?.TotalCompaniasDirectasTransporte ?? 0);
  const diferenciaGlobal = Number(resumen?.totalDiferenciaLitros ?? resumen?.TotalDiferenciaLitros ?? 0);
  const pctMermaGlobal = Number(resumen?.porcentajeMermaGlobal ?? resumen?.PorcentajeMermaGlobal ?? 0);

  const exportarExcel = () => {
    const rowsExport = registros.map((r) => ({
      Fecha: r.fecha ? String(r.fecha).split('T')[0] : '-',
      Ticket: r.controlRutaId ? `#${r.controlRutaId}` : '-',
      Finca: r.fincaNombre || '-',
      Propietario: r.propietario || '-',
      Servicio: r.tipoServicio || 'RUTA',
      LitrosBufala: Number(r.litrosFinca ?? 0),
      Chofer: r.choferNombre || '-',
      EstadoCustodia: r.estadoDestinoBufala || '-',
      MezcladaConVaca: r.mezcladaConVaca ? 'SÍ' : 'NO',
      Destino: r.destinosFinales || r.companiaNombre || '-',
      Observacion: r.observacion || '',
    }));
    const ws = XLSX.utils.json_to_sheet(rowsExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'TrazabilidadBufala');
    XLSX.writeFile(wb, `Trazabilidad_Bufala_${getHoyLocalYMD()}.xlsx`);
  };

  const columns: ColumnDef<any>[] = [
    {
      header: 'Fecha / Ticket',
      accessorKey: 'fecha',
      sortable: true,
      cell: (row) => (
        <div>
          <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '12.5px' }}>
            {row.fecha ? new Date(row.fecha).toLocaleDateString('es-VE') : '-'}
          </div>
          {row.controlRutaId && (
            <div style={{ fontSize: '11px', color: '#0284c7', fontWeight: 800, fontFamily: 'monospace' }}>
              Ticket #{row.controlRutaId}
            </div>
          )}
        </div>
      ),
    },
    {
      header: 'Finca Búfalera (Origen)',
      accessorKey: 'fincaNombre',
      sortable: true,
      cell: (row) => (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <i className="fa-solid fa-cow" style={{ color: '#0d9488' }}></i>
            <span style={{ fontWeight: 800, color: '#0f172a' }}>{row.fincaNombre || `Finca #${row.fincaId || 'Búfala'}`}</span>
          </div>
          {row.propietario && (
            <div style={{ fontSize: '11px', color: '#64748b', paddingLeft: '20px' }}>{row.propietario}</div>
          )}
        </div>
      ),
    },
    {
      header: 'Servicio',
      accessorKey: 'tipoServicio',
      sortable: true,
      cell: (row) => {
        const tipoStr = String(row.tipoServicio || '').toUpperCase();
        const esRuta = tipoStr ? tipoStr.includes('RUTA') : row.tipoServicioId === 1;
        return (
          <span
            className="badge"
            style={{
              background: esRuta ? '#e0f2fe' : '#fef3c7',
              color: esRuta ? '#0369a1' : '#92400e',
              border: `1px solid ${esRuta ? '#bae6fd' : '#fde68a'}`,
              fontWeight: 800,
              fontSize: '11px',
            }}
          >
            {esRuta ? '🏠 RUTA' : '🚛 TRANSPORTE'}
          </span>
        );
      },
    },
    {
      header: 'Volumen Búfala',
      accessorKey: 'litrosFinca',
      sortable: true,
      cell: (row) => (
        <span style={{ fontWeight: 900, color: '#0d9488', fontSize: '13.5px', fontFamily: 'monospace' }}>
          {Number(row.litrosFinca ?? row.litros ?? 0).toLocaleString('es-VE')} <small>Lts</small>
        </span>
      ),
    },
    {
      header: 'Chofer',
      accessorKey: 'choferNombre',
      sortable: true,
      cell: (row) => (
        <div style={{ fontWeight: 600, color: '#334155', fontSize: '12.5px' }}>
          <i className="fa-solid fa-id-card" style={{ color: '#64748b', marginRight: '5px' }}></i>
          {row.choferNombre || 'Chofer General'}
        </div>
      ),
    },
    {
      header: 'Estado / Custodia',
      accessorKey: 'estadoDestinoBufala',
      sortable: true,
      cell: (row) => {
        const estado = String(row.estadoDestinoBufala || 'EN RUTA / PENDIENTE');
        const esSilos = Boolean(row.esTanqueReceptoria);
        const esMezclada = Boolean(row.mezcladaConVaca);
        const esDespachada = Boolean(row.despachada || row.esDespachada || estado.toUpperCase().includes('DESPACHADA'));
        const bg = esMezclada
          ? '#fffbeb'
          : esSilos
          ? '#eff6ff'
          : esDespachada
          ? '#f5f3ff'
          : '#f1f5f9';
        const color = esMezclada
          ? '#b45309'
          : esSilos
          ? '#1d4ed8'
          : esDespachada
          ? '#6d28d9'
          : '#475569';
        const border = esMezclada
          ? '#fcd34d'
          : esSilos
          ? '#93c5fd'
          : esDespachada
          ? '#c4b5fd'
          : '#cbd5e1';

        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
            <span
              className="badge"
              style={{
                background: bg,
                color,
                border: `1px solid ${border}`,
                fontWeight: 800,
                fontSize: '10.5px',
                padding: '3px 8px',
                borderRadius: '6px',
              }}
            >
              {esSilos ? '🏪 ' : esDespachada ? '🚛 ' : '⏳ '}
              {estado}
            </span>
            {esMezclada && (
              <span style={{ fontSize: '10px', fontWeight: 700, color: '#d97706' }}>
                🔀 Unificada / Mezclada con Vaca
              </span>
            )}
          </div>
        );
      },
    },
    {
      header: 'Destino / Planta',
      accessorKey: 'companiaNombre',
      sortable: true,
      cell: (row) => (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#7c3aed', fontWeight: 700, fontSize: '12.5px' }}>
            <i className="fa-solid fa-building"></i>
            <span>{row.destinosFinales || row.companiaNombre || 'Silos / Receptoría'}</span>
          </div>
          {row.observacion && (
            <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '2px', maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={row.observacion}>
              {row.observacion}
            </div>
          )}
        </div>
      ),
    },
  ];

  if (!hasBufala) {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <div className="space-y-4">
      {/* HEADER COMPACTO */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 m-0">
            <span>🐃</span> Trazabilidad y Control de Leche Búfala
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 mb-0">
            Rastreo de leche de búfala: fincas de origen ➔ choferes y rutas ➔ compañías y receptorías por semana o fecha.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {hayFiltrosExtra && (
            <button
              type="button"
              onClick={limpiarFiltros}
              className="h-9 px-3 rounded-lg text-xs font-bold border border-slate-300 bg-white hover:bg-rose-50 text-rose-700 cursor-pointer"
            >
              <i className="fa-solid fa-filter-circle-xmark mr-1"></i>Limpiar
            </button>
          )}
          <button
            type="button"
            onClick={exportarExcel}
            className="h-9 px-3.5 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <i className="fa-solid fa-file-excel"></i> Exportar Excel
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="h-9 px-3 rounded-lg text-xs font-bold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <i className="fa-solid fa-print"></i> Imprimir
          </button>
          <button
            type="button"
            onClick={() => refetch()}
            className="h-9 px-2.5 rounded-lg text-xs font-bold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 inline-flex items-center justify-center cursor-pointer"
            title="Actualizar"
          >
            <i className={`fa-solid fa-rotate ${isLoading ? 'fa-spin' : ''}`}></i>
          </button>
        </div>
      </div>

      {/* BARRA DE FILTROS SUPERIOR */}
      <div
        className="content-card"
        style={{
          padding: '18px 20px',
          marginBottom: '22px',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '14px',
          boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '14px', borderBottom: '1px solid #f1f5f9', paddingBottom: '12px' }}>
          {/* MODO DE CONSULTA: POR SEMANA VS POR RANGO DE FECHAS */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '12px', fontWeight: 800, color: '#475569', textTransform: 'uppercase' }}>
                <i className="fa-solid fa-filter" style={{ color: '#0d9488', marginRight: '4px' }}></i> Período:
              </span>
              <div style={{ display: 'inline-flex', background: '#f1f5f9', padding: '3px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                <button
                  type="button"
                  onClick={() => setModoFiltro('semana')}
                  style={{
                    borderRadius: '7px',
                    fontWeight: 800,
                    padding: '5px 12px',
                    fontSize: '12px',
                    border: 'none',
                    background: modoFiltro === 'semana' ? '#0d9488' : 'transparent',
                    color: modoFiltro === 'semana' ? '#fff' : '#64748b',
                    cursor: 'pointer',
                  }}
                >
                  <i className="fa-solid fa-calendar-week" style={{ marginRight: '4px' }}></i> Por Semana
                </button>
                <button
                  type="button"
                  onClick={() => setModoFiltro('rango')}
                  style={{
                    borderRadius: '7px',
                    fontWeight: 700,
                    padding: '5px 12px',
                    fontSize: '12px',
                    border: 'none',
                    background: modoFiltro === 'rango' ? '#0d9488' : 'transparent',
                    color: modoFiltro === 'rango' ? '#fff' : '#64748b',
                    cursor: 'pointer',
                  }}
                >
                  <i className="fa-solid fa-calendar-days" style={{ marginRight: '4px' }}></i> Por Fechas
                </button>
              </div>
            </div>

            {/* FILTRO RÁPIDO SEGMENTADO POR TIPO DE SERVICIO */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginLeft: '6px' }}>
              <span style={{ fontSize: '12px', fontWeight: 800, color: '#475569', textTransform: 'uppercase' }}>
                <i className="fa-solid fa-tags" style={{ color: '#6366f1', marginRight: '4px' }}></i> Servicio:
              </span>
              <div style={{ display: 'inline-flex', background: '#f1f5f9', padding: '3px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                {(['TODOS', 'RUTA', 'TRANSPORTE'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTipoServicio(t)}
                    style={{
                      borderRadius: '7px',
                      fontWeight: 800,
                      padding: '5px 11px',
                      fontSize: '12px',
                      border: 'none',
                      background: tipoServicio === t ? '#6366f1' : 'transparent',
                      color: tipoServicio === t ? '#fff' : '#64748b',
                      cursor: 'pointer',
                    }}
                  >
                    {t === 'TODOS' ? '🐃 Todos' : t === 'RUTA' ? '🏠 RUTA' : '🚛 TRANSPORTE'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* CONTROLES DE FECHAS / SEMANAS */}
          {modoFiltro === 'semana' ? (
            <div style={{ minWidth: '280px' }}>
              <SearchableSelect
                options={[
                  { value: '', label: '⚡ Ver Todos los Ciclos' },
                  ...ciclos.map((c) => ({
                    value: String(c.id),
                    label: `Semana #${c.numeroSemana} (${new Date(c.fechaInicio).toLocaleDateString('es-VE')} - ${new Date(c.fechaFin).toLocaleDateString('es-VE')})`,
                  })),
                ]}
                value={cicloId ? String(cicloId) : ''}
                onChange={(val) => setCicloId(val ? Number(val) : undefined)}
                placeholder="⚡ Ver Todos los Ciclos"
                searchPlaceholder="Buscar semana..."
              />
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <label style={{ fontSize: '12px', fontWeight: 700, color: '#64748b' }}>Desde:</label>
              <input
                type="date"
                value={fechaDesde}
                onChange={(e) => setFechaDesde(e.target.value)}
                className="form-input"
                style={{ height: '36px', width: '145px', fontSize: '12.5px' }}
              />
              <label style={{ fontSize: '12px', fontWeight: 700, color: '#64748b' }}>Hasta:</label>
              <input
                type="date"
                value={fechaHasta}
                onChange={(e) => setFechaHasta(e.target.value)}
                className="form-input"
                style={{ height: '36px', width: '145px', fontSize: '12.5px' }}
              />
            </div>
          )}
        </div>

        {/* FILTROS POR FINCA, COMPAÑÍA Y CHOFER */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', alignItems: 'flex-end' }}>
          <div>
            <label style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <i className="fa-solid fa-seedling" style={{ color: '#10b981' }}></i> Finca de Origen:
            </label>
            <SearchableSelect
              options={[
                { value: '', label: '🏡 TODAS LAS FINCAS' },
                ...fincas.map((f) => ({ value: String(f.id), label: f.nombre })),
              ]}
              value={fincaFiltro}
              onChange={(val) => setFincaFiltro(val || '')}
              placeholder="🏡 TODAS LAS FINCAS"
              searchPlaceholder="Buscar finca..."
              allowClear
            />
          </div>

          <div>
            <label style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <i className="fa-solid fa-building" style={{ color: '#7c3aed' }}></i> Compañía / Destino:
            </label>
            <SearchableSelect
              options={[
                { value: '', label: '🏢 TODAS LAS COMPAÑÍAS' },
                ...companias.map((c) => ({ value: String(c.id), label: c.nombre })),
              ]}
              value={companiaFiltro}
              onChange={(val) => setCompaniaFiltro(val || '')}
              placeholder="🏢 TODAS LAS COMPAÑÍAS"
              searchPlaceholder="Buscar compañía..."
              allowClear
            />
          </div>

          <div>
            <label style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <i className="fa-solid fa-id-card" style={{ color: '#0284c7' }}></i> Conductor:
            </label>
            <SearchableSelect
              options={[
                { value: '', label: '🚚 TODOS LOS CONDUCTORES' },
                ...choferes.map((ch) => ({ value: String(ch.id), label: ch.nombreCompleto })),
              ]}
              value={choferFiltro}
              onChange={(val) => setChoferFiltro(val || '')}
              placeholder="🚚 TODOS LOS CONDUCTORES"
              searchPlaceholder="Buscar conductor..."
              allowClear
            />
          </div>
        </div>
      </div>

      {/* KPIS EJECUTIVOS */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px', marginBottom: '22px' }}>
        {/* 1. TOTAL FINCAS BÚFALA */}
        <div className="content-card" style={{ background: 'linear-gradient(135deg, #f0fdfa, #ccfbf1)', border: '1.5px solid #99f6e4', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <span style={{ fontSize: '11px', fontWeight: 800, color: '#0d9488', textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: '4px' }}>
                🐃 Recolectada (Fincas)
              </span>
              <div style={{ fontSize: '24px', fontWeight: 900, color: '#115e59', fontFamily: 'monospace' }}>
                {totalLitrosFincas.toLocaleString()} <small style={{ fontSize: '13px', fontWeight: 700, color: '#0d9488' }}>Lts</small>
              </div>
              <div style={{ display: 'flex', gap: '4px', marginTop: '5px', flexWrap: 'wrap' }}>
                <span className="badge" style={{ background: '#e0f2fe', color: '#0369a1', border: '1px solid #bae6fd', fontSize: '10px', fontWeight: 800 }}>
                  🏠 Ruta: {litrosRuta.toLocaleString()} L
                </span>
                <span className="badge" style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a', fontSize: '10px', fontWeight: 800 }}>
                  🚛 Flete: {litrosTransporte.toLocaleString()} L
                </span>
              </div>
            </div>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(13, 148, 136, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0d9488', fontSize: '18px' }}>
              <i className="fa-solid fa-cow"></i>
            </div>
          </div>
        </div>

        {/* 2. EN TANQUES RECEPTORÍA */}
        <div className="content-card" style={{ background: 'linear-gradient(135deg, #eff6ff, #dbeafe)', border: '1.5px solid #93c5fd', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <span style={{ fontSize: '11px', fontWeight: 800, color: '#1d4ed8', textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: '4px' }}>
                🏪 En Tanques (Receptoría)
              </span>
              <div style={{ fontSize: '24px', fontWeight: 900, color: '#1e3a8a', fontFamily: 'monospace' }}>
                {litrosTanques.toLocaleString()} <small style={{ fontSize: '13px', fontWeight: 700, color: '#2563eb' }}>Lts</small>
              </div>
              <span style={{ fontSize: '10.5px', color: '#2563eb', fontWeight: 700, display: 'block', marginTop: '5px' }}>
                <i className="fa-solid fa-boxes-stacked" style={{ marginRight: '4px' }}></i> Acopio para despacho
              </span>
            </div>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(37, 99, 235, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#1d4ed8', fontSize: '18px' }}>
              <i className="fa-solid fa-warehouse"></i>
            </div>
          </div>
        </div>

        {/* 3. ENTREGADO A COMPAÑÍAS */}
        <div className="content-card" style={{ background: 'linear-gradient(135deg, #faf5ff, #f3e8ff)', border: '1.5px solid #d8b4fe', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <span style={{ fontSize: '11px', fontWeight: 800, color: '#7e22ce', textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: '4px' }}>
                🏢 Despachada a Compañías
              </span>
              <div style={{ fontSize: '24px', fontWeight: 900, color: '#581c87', fontFamily: 'monospace' }}>
                {litrosCompanias.toLocaleString('es-VE')} <small style={{ fontSize: '13px', fontWeight: 700, color: '#9333ea' }}>Lts</small>
              </div>
              <div style={{ display: 'flex', gap: '4px', marginTop: '5px', flexWrap: 'wrap' }}>
                <span className="badge" style={{ background: '#ede9fe', color: '#6d28d9', border: '1px solid #c4b5fd', fontSize: '10px', fontWeight: 800 }}>
                  🏠 Ruta: {litrosCompaniasRuta.toLocaleString('es-VE')} L
                </span>
                <span className="badge" style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a', fontSize: '10px', fontWeight: 800 }}>
                  🚛 Flete: {litrosCompaniasTrans.toLocaleString('es-VE')} L
                </span>
              </div>
            </div>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(126, 34, 206, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#7e22ce', fontSize: '18px' }}>
              <i className="fa-solid fa-building"></i>
            </div>
          </div>
        </div>

        {/* 4. UNIFICADA CON VACA / PENDIENTE EN RUTA */}
        <div className="content-card" style={{ background: 'linear-gradient(135deg, #fffbeb, #fef3c7)', border: '1.5px solid #fcd34d', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <span style={{ fontSize: '11px', fontWeight: 800, color: '#b45309', textTransform: 'uppercase', letterSpacing: '0.5px', display: 'block', marginBottom: '4px' }}>
                🔀 Unificada / Mezclada con Vaca
              </span>
              <div style={{ fontSize: '24px', fontWeight: 900, color: '#78350f', fontFamily: 'monospace' }}>
                {litrosMezcladaConVaca.toLocaleString('es-VE')} <small style={{ fontSize: '13px', fontWeight: 700, color: '#d97706' }}>Lts</small>
              </div>
              <span style={{ fontSize: '10.5px', color: '#92400e', fontWeight: 700, display: 'block', marginTop: '5px' }}>
                Pendiente / Dif.: {diferenciaGlobal.toLocaleString('es-VE')} L ({pctMermaGlobal}%)
              </span>
            </div>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(217, 119, 6, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#b45309', fontSize: '18px' }}>
              <i className="fa-solid fa-code-merge"></i>
            </div>
          </div>
        </div>
      </div>

      {/* Tabla de Trazabilidad */}
      <DataTable
        data={registros}
        columns={columns}
        isLoading={isLoading}
        searchPlaceholder="Buscar por finca, ticket, chofer, estado o compañía..."
        exportFileName="trazabilidad_bufala"
        searchFilter={(row, term) =>
          Boolean(
            (row.fincaNombre && row.fincaNombre.toLowerCase().includes(term)) ||
            (row.choferNombre && row.choferNombre.toLowerCase().includes(term)) ||
            (row.companiaNombre && row.companiaNombre.toLowerCase().includes(term)) ||
            (row.destinosFinales && row.destinosFinales.toLowerCase().includes(term)) ||
            (row.estadoDestinoBufala && row.estadoDestinoBufala.toLowerCase().includes(term)) ||
            (row.controlRutaId && String(row.controlRutaId).includes(term))
          )
        }
      />
    </div>
  );
};

export default BufalaPage;
