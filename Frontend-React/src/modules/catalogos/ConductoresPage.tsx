import React, { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { catalogosApi } from '@/api/catalogos.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import type { ChoferDto, CamionDto } from '@/types';

export const ConductoresPage: React.FC = () => {
  const navigate = useNavigate();
  const { canCreate, canEdit } = useModulePermissions('CONDUCTORES');

  // Modal informativo para Ficha Detallada
  const [modalFicha, setModalFicha] = useState(false);
  const [choferSeleccionado, setChoferSeleccionado] = useState<ChoferDto | null>(null);
  const [filtroKpi, setFiltroKpi] = useState<'TODOS' | 'ACTIVOS' | 'CON_CAMION' | 'SIN_CAMION'>('ACTIVOS');

  // Queries
  const { data: choferes = [], isLoading } = useQuery<ChoferDto[]>({
    queryKey: ['choferes'],
    queryFn: () => catalogosApi.getChoferes(),
  });

  const { data: camiones = [] } = useQuery<CamionDto[]>({
    queryKey: ['camiones'],
    queryFn: () => catalogosApi.getCamiones(false),
  });

  // Métricas informativas de la flota y filtro rápido por KPI
  const tieneCamion = (c: ChoferDto) =>
    Boolean(c.camionPlaca || c.vehiculoPlaca || camiones.some((cam) => cam.usuarioId === c.id));
  const totalChoferes = choferes.length;
  const activosCount = choferes.filter((c) => c.activo !== false).length;
  const conCamionCount = choferes.filter((c) => tieneCamion(c)).length;
  const sinCamionCount = totalChoferes - conCamionCount;

  const choferesFiltrados = useMemo(() => {
    return choferes.filter((c) => {
      if (filtroKpi === 'ACTIVOS') return c.activo !== false;
      if (filtroKpi === 'CON_CAMION') return tieneCamion(c);
      if (filtroKpi === 'SIN_CAMION') return !tieneCamion(c);
      return true;
    });
  }, [choferes, camiones, filtroKpi]);

  const verFicha = (item: ChoferDto) => {
    setChoferSeleccionado(item);
    setModalFicha(true);
  };

  const columns: ColumnDef<ChoferDto>[] = [
    {
      header: 'Conductor / Chofer',
      accessorKey: 'nombreCompleto',
      sortable: true,
      cell: (row) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #e0f2fe, #bae6fd)',
              color: '#0284c7',
              border: '1.5px solid #7dd3fc',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: '14px',
              flexShrink: 0,
            }}
          >
            {row.nombreCompleto?.charAt(0).toUpperCase() || 'C'}
          </div>
          <div>
            <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '13.5px' }}>{row.nombreCompleto}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '2px' }}>
              <span style={{ fontSize: '11px', color: '#475569', fontFamily: 'monospace', fontWeight: 600 }}>
                C.I: {row.cedula || 'S/C'}
              </span>
              {row.username && (
                <span
                  style={{
                    fontSize: '10.5px',
                    color: '#2563eb',
                    background: '#eff6ff',
                    padding: '1px 6px',
                    borderRadius: '4px',
                    border: '1px solid #dbeafe',
                    fontWeight: 700,
                  }}
                >
                  @{row.username}
                </span>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      header: 'Contacto',
      accessorKey: 'telefono',
      cell: (row) => (
        <div>
          {row.telefono ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', color: '#1e293b' }}>
              <i className="fa-solid fa-phone" style={{ color: '#0284c7', fontSize: '11px' }}></i>
              <a
                href={`tel:${row.telefono}`}
                style={{ color: '#0284c7', textDecoration: 'none', fontWeight: 600 }}
                title="Llamar"
              >
                {row.telefono}
              </a>
              <a
                href={`https://wa.me/${row.telefono.replace(/[^0-9]/g, '')}`}
                target="_blank"
                rel="noreferrer"
                style={{ color: '#16a34a', marginLeft: '4px' }}
                title="Enviar WhatsApp"
              >
                <i className="fa-brands fa-whatsapp"></i>
              </a>
            </div>
          ) : (
            <span style={{ fontSize: '11.5px', color: '#94a3b8', fontStyle: 'italic' }}>Sin teléfono</span>
          )}
          {row.email && (
            <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
              <i className="fa-regular fa-envelope" style={{ marginRight: '4px', fontSize: '10px' }}></i>
              {row.email}
            </div>
          )}
        </div>
      ),
    },
    {
      header: 'Cisterna / Camión Asignado',
      cell: (row) => {
        const camionAsignado = camiones.find((c) => c.usuarioId === row.id);
        const placa = row.camionPlaca || row.vehiculoPlaca || camionAsignado?.placa;
        const modelo =
          (camionAsignado as any)?.marcaModelo ||
          row.camionModelo ||
          [camionAsignado?.marca, camionAsignado?.modelo].filter(Boolean).join(' ').trim();
        const capacidad = row.capacidadLitros || camionAsignado?.capacidadLitros;

        return placa ? (
          <div style={{ display: 'inline-flex', flexDirection: 'column', gap: '2px' }}>
            <span
              className="badge"
              style={{
                background: '#f0fdf4',
                color: '#15803d',
                border: '1px solid #bbf7d0',
                fontWeight: 800,
                padding: '4px 9px',
                fontSize: '12px',
                borderRadius: '6px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                width: 'fit-content',
              }}
            >
              <i className="fa-solid fa-truck-droplet" style={{ color: '#16a34a' }}></i>
              {placa}
            </span>
            {(modelo || capacidad) && (
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>
                {modelo ? `${modelo} ` : ''}
                {capacidad ? `• ${capacidad.toLocaleString()} Lts` : ''}
              </span>
            )}
          </div>
        ) : (
          <span
            className="badge"
            style={{
              background: '#f8fafc',
              color: '#94a3b8',
              border: '1px solid #e2e8f0',
              fontWeight: 600,
              fontSize: '11.5px',
              padding: '3px 8px',
              fontStyle: 'italic',
            }}
          >
            <i className="fa-solid fa-circle-exclamation" style={{ marginRight: '4px', color: '#cbd5e1' }}></i>
            Sin cisterna asignada
          </span>
        );
      },
    },
    {
      header: 'Esquema de Pago',
      cell: (row) => (
        <div>
          {row.tarifaPorLitro !== undefined && row.tarifaPorLitro > 0 ? (
            <div style={{ fontWeight: 800, color: '#047857', fontSize: '12.5px' }}>
              ${Number(row.tarifaPorLitro).toFixed(4)} <span style={{ fontSize: '10.5px', fontWeight: 600 }}>$/Lt</span>
            </div>
          ) : (
            <span style={{ fontSize: '11.5px', color: '#94a3b8' }}>Tarifa no fijada</span>
          )}
          {row.sueldoBase !== undefined && row.sueldoBase > 0 && (
            <div style={{ fontSize: '11px', color: '#475569', fontWeight: 600, marginTop: '2px' }}>
              Sueldo: ${Number(row.sueldoBase).toFixed(2)} ({row.frecuenciaPago || 'Semanal'})
            </div>
          )}
        </div>
      ),
    },
    {
      header: 'Datos Bancarios',
      cell: (row) => {
        const tieneBanco = Boolean(row.bancoNombre || row.numeroCuenta);
        const tienePagoMovil = Boolean(row.cedulaPagoMovil || row.telefonoPagoMovil);

        if (!tieneBanco && !tienePagoMovil) {
          return <span style={{ fontSize: '11.5px', color: '#94a3b8', fontStyle: 'italic' }}>Sin registrar</span>;
        }

        return (
          <div style={{ fontSize: '11.5px', color: '#334155' }}>
            {tieneBanco && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 700 }}>
                <i className="fa-solid fa-building-columns" style={{ color: '#0284c7', fontSize: '10px' }}></i>
                <span>{row.bancoNombre || 'Banco'}</span>
                {row.numeroCuenta && (
                  <span style={{ fontFamily: 'monospace', color: '#64748b', fontWeight: 500 }}>
                    ...{row.numeroCuenta.slice(-4)}
                  </span>
                )}
              </div>
            )}
            {tienePagoMovil && (
              <div style={{ color: '#16a34a', fontSize: '10.5px', fontWeight: 600, marginTop: '2px' }}>
                <i className="fa-solid fa-mobile-screen-button" style={{ marginRight: '4px' }}></i>
                P. Móvil: {row.telefonoPagoMovil || row.cedulaPagoMovil}
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: 'Estado',
      accessorKey: 'activo',
      sortable: true,
      cell: (row) => {
        const esActivo = row.activo !== false;
        return esActivo ? (
          <span
            className="badge"
            style={{
              background: '#ecfdf5',
              color: '#059669',
              border: '1px solid #a7f3d0',
              fontWeight: 800,
              padding: '3px 8px',
              fontSize: '11.5px',
              borderRadius: '6px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <i className="fa-solid fa-circle-check" style={{ fontSize: '10px' }}></i>
            Activo
          </span>
        ) : (
          <span
            className="badge"
            style={{
              background: '#fef2f2',
              color: '#dc2626',
              border: '1px solid #fecaca',
              fontWeight: 800,
              padding: '3px 8px',
              fontSize: '11.5px',
              borderRadius: '6px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <i className="fa-solid fa-circle-xmark" style={{ fontSize: '10px' }}></i>
            Inactivo
          </span>
        );
      },
    },
    {
      header: 'Acciones',
      className: 'text-right',
      cell: (row) => (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button
            type="button"
            onClick={() => verFicha(row)}
            className="btn btn-sm btn-primary"
            style={{
              height: '32px',
              padding: '0 12px',
              fontSize: '12px',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              borderRadius: '6px',
              background: '#2563eb',
              border: 'none',
              boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
            }}
            title="Ver Ficha Detallada del Conductor"
          >
            <i className="fa-solid fa-id-badge"></i> Ver Ficha
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => navigate('/usuarios')}
              className="btn btn-sm btn-outline"
              style={{
                height: '32px',
                padding: '0 10px',
                fontSize: '12px',
                fontWeight: 600,
                borderRadius: '6px',
                color: '#475569',
              }}
              title="Ir a Usuarios para editar credenciales o datos"
            >
              <i className="fa-solid fa-user-pen"></i>
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      {/* HEADER COMPACTO */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 m-0">
            <i className="fa-solid fa-id-card text-blue-600"></i>
            Conductores &amp; Choferes
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 mb-0">
            Directorio de choferes, cisterna habitual y condiciones de pago. Las cuentas y accesos se gestionan en{' '}
            <button
              type="button"
              onClick={() => navigate('/usuarios')}
              className="text-blue-600 hover:underline font-bold cursor-pointer bg-transparent border-none p-0"
            >
              Usuarios
            </button>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(canCreate || canEdit) && (
            <button
              type="button"
              onClick={() => navigate('/usuarios')}
              className="h-9 px-3.5 rounded-lg text-xs font-bold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-users-gear text-blue-600"></i>
              Gestión de Usuarios
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/camiones')}
            className="h-9 px-3.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <i className="fa-solid fa-truck-front"></i>
            Parque de Camiones
          </button>
        </div>
      </div>

      {/* 4 KPIs COMPACTOS Y CLICABLES */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setFiltroKpi('TODOS')}
          className={`text-left px-4 py-3 rounded-xl border bg-white shadow-xs flex items-center justify-between cursor-pointer transition ${
            filtroKpi === 'TODOS' ? 'border-blue-400 ring-2 ring-blue-100' : 'border-slate-200 hover:border-blue-300'
          }`}
        >
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase">Total Conductores</div>
            <div className="text-xl font-black text-slate-900 mt-0.5">{totalChoferes}</div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
            <i className="fa-solid fa-id-card"></i>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFiltroKpi('ACTIVOS')}
          className={`text-left px-4 py-3 rounded-xl border bg-white shadow-xs flex items-center justify-between cursor-pointer transition ${
            filtroKpi === 'ACTIVOS' ? 'border-emerald-400 ring-2 ring-emerald-100' : 'border-slate-200 hover:border-emerald-300'
          }`}
        >
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase">Activos</div>
            <div className="text-xl font-black text-emerald-700 mt-0.5">{activosCount}</div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <i className="fa-solid fa-circle-check"></i>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFiltroKpi((prev) => (prev === 'CON_CAMION' ? 'ACTIVOS' : 'CON_CAMION'))}
          className={`text-left px-4 py-3 rounded-xl border bg-white shadow-xs flex items-center justify-between cursor-pointer transition ${
            filtroKpi === 'CON_CAMION' ? 'border-sky-400 ring-2 ring-sky-100' : 'border-slate-200 hover:border-sky-300'
          }`}
        >
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase">Con Cisterna</div>
            <div className="text-xl font-black text-sky-700 mt-0.5">{conCamionCount}</div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center">
            <i className="fa-solid fa-truck-moving"></i>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFiltroKpi((prev) => (prev === 'SIN_CAMION' ? 'ACTIVOS' : 'SIN_CAMION'))}
          className={`text-left px-4 py-3 rounded-xl border bg-white shadow-xs flex items-center justify-between cursor-pointer transition ${
            filtroKpi === 'SIN_CAMION' ? 'border-amber-400 ring-2 ring-amber-100' : 'border-slate-200 hover:border-amber-300'
          }`}
        >
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase">Sin Cisterna</div>
            <div className={`text-xl font-black mt-0.5 ${sinCamionCount > 0 ? 'text-amber-600' : 'text-slate-500'}`}>
              {sinCamionCount}
            </div>
          </div>
          <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${sinCamionCount > 0 ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-400'}`}>
            <i className="fa-solid fa-triangle-exclamation"></i>
          </div>
        </button>
      </div>

      {/* TABLA PRINCIPAL DE CONDUCTORES */}
      <DataTable
        data={choferesFiltrados}
        columns={columns}
        isLoading={isLoading}
        searchPlaceholder="Buscar por nombre, cédula, usuario o placa..."
        exportFileName="directorio_conductores_flota"
        searchFilter={(row, term) => {
          const t = term.toLowerCase();
          return Boolean(
            row.nombreCompleto?.toLowerCase().includes(t) ||
              row.cedula?.toLowerCase().includes(t) ||
              row.username?.toLowerCase().includes(t) ||
              row.vehiculoPlaca?.toLowerCase().includes(t) ||
              row.camionPlaca?.toLowerCase().includes(t) ||
              row.telefono?.includes(t)
          );
        }}
      />

      {/* MODAL INFORMATIVO: FICHA INTEGRAL DEL CONDUCTOR */}
      {modalFicha && choferSeleccionado && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(4px)',
          }}
        >
          <div
            className="bg-white w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl shadow-2xl border border-slate-200"
          >
            {/* CABECERA DE LA FICHA (ALTO CONTRASTE) */}
            <div className="px-6 py-4 bg-gradient-to-r from-slate-900 to-slate-800 text-white flex items-center justify-between rounded-t-2xl">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-full bg-gradient-to-br from-sky-500 to-blue-600 text-white border-2 border-white/25 flex items-center justify-center font-black text-lg shrink-0">
                  {choferSeleccionado.nombreCompleto?.charAt(0).toUpperCase()}
                </div>
                <div>
                  <h3 className="m-0 text-base font-extrabold text-white leading-tight">
                    {choferSeleccionado.nombreCompleto}
                  </h3>
                  <div className="flex items-center gap-2.5 mt-1">
                    <span className="text-xs text-slate-200 font-mono font-semibold">
                      C.I: {choferSeleccionado.cedula || 'Sin Cédula'}
                    </span>
                    <span
                      className={`text-[10.5px] px-2 py-0.5 rounded-full font-extrabold ${
                        choferSeleccionado.activo !== false
                          ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                          : 'bg-rose-500/25 text-rose-200 border border-rose-400/40'
                      }`}
                    >
                      {choferSeleccionado.activo !== false ? 'ACTIVO' : 'INACTIVO'}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setModalFicha(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-lg cursor-pointer transition"
                title="Cerrar"
              >
                &times;
              </button>
            </div>

            {/* CUERPO DE LA FICHA */}
            <div className="p-5 space-y-4">
              {/* SECCIÓN 1: DATOS PERSONALES Y USUARIO (GRID 2x2 BALANCEADO) */}
              <div>
                <h4 className="text-xs font-extrabold text-blue-700 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                  <i className="fa-solid fa-user"></i> Datos Personales &amp; Acceso
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <div>
                    <span className="text-[11px] text-slate-500 block">Usuario</span>
                    <strong className="text-xs text-slate-900 font-mono">
                      @{choferSeleccionado.username || 'sin_usuario'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">Teléfono Móvil</span>
                    {choferSeleccionado.telefono ? (
                      <strong className="text-xs text-slate-900 font-mono">{choferSeleccionado.telefono}</strong>
                    ) : (
                      <span className="text-xs text-slate-400 italic">No registrado</span>
                    )}
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">Correo Electrónico</span>
                    {choferSeleccionado.email ? (
                      <strong className="text-xs text-slate-900 break-all">{choferSeleccionado.email}</strong>
                    ) : (
                      <span className="text-xs text-slate-400 italic">No registrado</span>
                    )}
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">Rol en Sistema</span>
                    <strong className="text-xs text-blue-700">
                      {(choferSeleccionado as any).rolNombre || (choferSeleccionado as any).rol || 'Conductor'}
                    </strong>
                  </div>
                </div>
              </div>

              {/* SECCIÓN 2: CISTERNA / CAMIÓN ASIGNADO */}
              <div>
                <h4 className="text-xs font-extrabold text-emerald-700 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                  <i className="fa-solid fa-truck"></i> Unidad Cisterna Asignada
                </h4>
                {(() => {
                  const camAsig = camiones.find((c) => c.usuarioId === choferSeleccionado.id);
                  const placa = choferSeleccionado.camionPlaca || choferSeleccionado.vehiculoPlaca || camAsig?.placa;
                  const rawModelo =
                    (camAsig as any)?.marcaModelo ||
                    choferSeleccionado.camionModelo ||
                    [camAsig?.marca, camAsig?.modelo].filter(Boolean).join(' ').trim();
                  // Evitar marca duplicada (ej. "Mack Mack R-600")
                  const modeloLimpio = rawModelo
                    ? rawModelo.replace(/^(\S+)\s+\1\b/i, '$1').trim()
                    : '';
                  const capacidad = choferSeleccionado.capacidadLitros || camAsig?.capacidadLitros;

                  return (
                    <div
                      className={`grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl border ${
                        placa ? 'bg-emerald-50/70 border-emerald-200' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div>
                        <span className="text-[11px] text-slate-500 block">Placa de la Unidad</span>
                        {placa ? (
                          <strong className="text-sm font-black font-mono text-emerald-800">{placa}</strong>
                        ) : (
                          <span className="text-xs text-slate-400 italic">Sin asignar</span>
                        )}
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500 block">Vehículo / Modelo</span>
                        {modeloLimpio ? (
                          <strong className="text-xs text-slate-900">{modeloLimpio}</strong>
                        ) : (
                          <span className="text-xs text-slate-400 italic">No especificado</span>
                        )}
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500 block">Capacidad de Carga</span>
                        {capacidad ? (
                          <strong className="text-xs font-mono text-slate-900">{capacidad.toLocaleString('es-VE')} Litros</strong>
                        ) : (
                          <span className="text-xs text-slate-400 italic">No registrada</span>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* SECCIÓN 3: ESQUEMA DE PAGO Y CONDICIONES */}
              <div>
                <h4 className="text-xs font-extrabold text-amber-700 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                  <i className="fa-solid fa-file-invoice-dollar"></i> Condiciones Económicas &amp; Liquidación
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-amber-50/70 p-3.5 rounded-xl border border-amber-200">
                  <div>
                    <span className="text-[11px] text-amber-900/75 block">Tarifa por Litro</span>
                    {choferSeleccionado.tarifaPorLitro !== undefined && choferSeleccionado.tarifaPorLitro > 0 ? (
                      <strong className="text-sm font-black font-mono text-amber-800">
                        ${Number(choferSeleccionado.tarifaPorLitro).toFixed(4)} /Lt
                      </strong>
                    ) : (
                      <span className="text-xs text-amber-700/60 italic">No fijada</span>
                    )}
                  </div>
                  <div>
                    <span className="text-[11px] text-amber-900/75 block">Sueldo Base (USD)</span>
                    <strong className="text-sm font-black font-mono text-amber-950">
                      ${Number(choferSeleccionado.sueldoBase || 0).toFixed(2)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[11px] text-amber-900/75 block">Frecuencia de Pago</span>
                    <strong className="text-xs font-bold text-amber-950">
                      {choferSeleccionado.frecuenciaPago || 'Semanal'}
                    </strong>
                  </div>
                </div>
              </div>

              {/* SECCIÓN 4: INFORMACIÓN BANCARIA Y PAGO MÓVIL */}
              <div>
                <h4 className="text-xs font-extrabold text-slate-600 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                  <i className="fa-solid fa-building-columns"></i> Cuentas Bancarias &amp; Pago Móvil
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <div>
                    <span className="text-[11px] text-slate-500 block">Banco Receptor</span>
                    {choferSeleccionado.bancoNombre ? (
                      <strong className="text-xs text-slate-900">{choferSeleccionado.bancoNombre}</strong>
                    ) : (
                      <span className="text-xs text-slate-400 italic">No especificado</span>
                    )}
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">Número de Cuenta</span>
                    {choferSeleccionado.numeroCuenta ? (
                      <strong className="text-xs font-mono text-slate-900">{choferSeleccionado.numeroCuenta}</strong>
                    ) : (
                      <span className="text-xs text-slate-400 italic">No especificada</span>
                    )}
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">Cédula Pago Móvil</span>
                    {choferSeleccionado.cedulaPagoMovil || choferSeleccionado.cedula ? (
                      <strong className="text-xs font-mono text-slate-900">
                        {choferSeleccionado.cedulaPagoMovil || choferSeleccionado.cedula}
                      </strong>
                    ) : (
                      <span className="text-xs text-slate-400 italic">No especificada</span>
                    )}
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">Teléfono Pago Móvil</span>
                    {choferSeleccionado.telefonoPagoMovil || choferSeleccionado.telefono ? (
                      <strong className="text-xs font-mono text-slate-900">
                        {choferSeleccionado.telefonoPagoMovil || choferSeleccionado.telefono}
                      </strong>
                    ) : (
                      <span className="text-xs text-slate-400 italic">No especificado</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* FOOTER DE LA FICHA */}
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between rounded-b-2xl">
              {canEdit ? (
                <button
                  type="button"
                  onClick={() => {
                    setModalFicha(false);
                    navigate('/usuarios');
                  }}
                  className="h-9 px-3.5 rounded-lg border border-blue-200 bg-white hover:bg-blue-50 text-blue-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-solid fa-user-pen"></i> Editar en Usuarios
                </button>
              ) : (
                <div />
              )}

              <button
                type="button"
                onClick={() => setModalFicha(false)}
                className="h-9 px-5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                Cerrar Ficha
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ConductoresPage;
