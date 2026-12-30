import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { mantenimientoApi } from '@/api/mantenimiento.api';
import { ImagenLightboxModal } from '@/modules/operaciones/components/ImagenLightboxModal';
import type { ExpedienteCamionDto } from '@/types';

interface Props {
  camionId: number | null;
  onClose: () => void;
}

type TabExpediente = 'taller' | 'combustible' | 'repuestos' | 'fotos';

const fmtFecha = (raw?: string | null) => {
  if (!raw) return '-';
  const d = String(raw).split('T')[0];
  const p = d.split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
};

export const ExpedienteCamionModal: React.FC<Props> = ({ camionId, onClose }) => {
  const [tab, setTab] = useState<TabExpediente>('taller');
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);

  const { data: exp, isLoading, isError } = useQuery<ExpedienteCamionDto>({
    queryKey: ['expediente-camion', camionId],
    queryFn: () => mantenimientoApi.getExpedienteCamion(camionId!),
    enabled: Boolean(camionId && camionId > 0),
  });

  const galeriaFotos = useMemo(() => {
    if (!exp) return [];
    const list: Array<{ src: string; titulo: string; subtitulo: string; tipo: string }> = [];
    exp.mantenimientos.forEach((m) => {
      if (m.fotoUrl) {
        list.push({
          src: m.fotoUrl,
          titulo: `Avería/Evento: ${m.titulo}`,
          subtitulo: `${fmtFecha(m.fechaEvento)} • ${m.estado}`,
          tipo: 'AVERIA',
        });
      }
      if (m.fotoSolucionUrl) {
        list.push({
          src: m.fotoSolucionUrl,
          titulo: `Reparación: ${m.titulo}`,
          subtitulo: `${fmtFecha(m.fechaResolucion || m.fechaEvento)} • Taller`,
          tipo: 'SOLUCION',
        });
      }
    });
    exp.combustible.forEach((f) => {
      if (f.fotoUrl) {
        list.push({
          src: f.fotoUrl,
          titulo: `Combustible: ${Number(f.litros || 0).toLocaleString('es-VE')} L ${f.tipoCombustible}`,
          subtitulo: `${fmtFecha(f.fecha)} • ${f.estacion || (f.origenCombustible === 'BOMBA_EXTERNA' ? 'Bomba Externa' : 'Tanque Interno')}`,
          tipo: 'COMBUSTIBLE',
        });
      }
    });
    return list;
  }, [exp]);

  if (!camionId) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[90vh] bg-white rounded-2xl border border-slate-300 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div
          className="px-5 py-4 flex items-center justify-between text-white shrink-0"
          style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e40af 100%)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center text-lg shrink-0">
              <i className="fa-solid fa-truck-fast"></i>
            </div>
            <div className="min-w-0">
              <h3 className="m-0 text-base font-extrabold truncate">
                {exp ? `Expediente Unidad: ${exp.marcaModelo ? `${exp.marcaModelo} · ${exp.placa}` : exp.placa}` : 'Expediente del Camión'}
              </h3>
              <p className="m-0 text-xs text-blue-100 truncate">
                {exp
                  ? `Chofer: ${exp.choferNombre || 'Sin asignar'} • Odómetro: ${Number(exp.odometroActualKm || 0).toLocaleString('es-VE')} Km • Estado: ${exp.estado}`
                  : 'Cargando historial integral (Taller, Combustible, Repuestos y Fotos)...'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white border-0 flex items-center justify-center text-base cursor-pointer shrink-0"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {isLoading ? (
            <div className="py-12 text-center text-slate-500 text-sm">
              <i className="fa-solid fa-spinner fa-spin text-2xl text-blue-600 mb-2 block"></i>
              Cargando expediente completo del camión...
            </div>
          ) : isError || !exp ? (
            <div className="py-10 text-center text-rose-600 text-sm font-bold">
              No se pudo cargar el expediente de esta unidad.
            </div>
          ) : (
            <>
              {/* KPIs */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
                  <div className="text-[10.5px] font-extrabold text-amber-800 uppercase">Taller & Averías</div>
                  <div className="text-xl font-black text-amber-900 mt-0.5">{exp.totalMantenimientos}</div>
                  <div className="text-[11px] text-amber-700 font-semibold">
                    {exp.averiasAbiertas} abierta(s) • ${Number(exp.totalMantenimientoUSD || 0).toFixed(2)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200">
                  <div className="text-[10.5px] font-extrabold text-sky-800 uppercase">Combustible</div>
                  <div className="text-xl font-black text-sky-900 mt-0.5">
                    {Number(exp.totalCombustibleLitros || 0).toLocaleString('es-VE')} L
                  </div>
                  <div className="text-[11px] text-sky-700 font-semibold">
                    {exp.totalCargasCombustible} carga(s) • ${Number(exp.totalCombustibleUSD || 0).toFixed(2)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200">
                  <div className="text-[10.5px] font-extrabold text-indigo-800 uppercase">Repuestos / Aceites</div>
                  <div className="text-xl font-black text-indigo-900 mt-0.5">{exp.totalMovimientosRepuestos}</div>
                  <div className="text-[11px] text-indigo-700 font-semibold">
                    ${Number(exp.totalRepuestosUSD || 0).toFixed(2)} acumulados
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="text-[10.5px] font-extrabold text-emerald-800 uppercase">Evidencia Fotográfica</div>
                  <div className="text-xl font-black text-emerald-900 mt-0.5">{galeriaFotos.length}</div>
                  <div className="text-[11px] text-emerald-700 font-semibold">
                    Averías, reparaciones y recibos
                  </div>
                </div>
              </div>

              {/* Tabs */}
              <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
                {[
                  { id: 'taller' as TabExpediente, label: `Taller y Averías (${exp.mantenimientos.length})`, icon: 'fa-wrench' },
                  { id: 'combustible' as TabExpediente, label: `Combustible (${exp.combustible.length})`, icon: 'fa-gas-pump' },
                  { id: 'repuestos' as TabExpediente, label: `Repuestos (${exp.repuestos.length})`, icon: 'fa-gears' },
                  { id: 'fotos' as TabExpediente, label: `Galería Fotos (${galeriaFotos.length})`, icon: 'fa-images' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border cursor-pointer transition-all inline-flex items-center gap-1.5 ${
                      tab === t.id
                        ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <i className={`fa-solid ${t.icon}`}></i> {t.label}
                  </button>
                ))}
              </div>

              {/* TAB 1: TALLER Y AVERÍAS */}
              {tab === 'taller' && (
                <div className="space-y-2.5">
                  {exp.mantenimientos.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      Este camión no tiene eventos de taller o averías registradas.
                    </div>
                  ) : (
                    exp.mantenimientos.map((m) => (
                      <div key={m.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1 flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-black text-slate-900">{m.titulo}</span>
                            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                              {m.tipoEvento}
                            </span>
                            <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                              ['RESUELTO', 'COMPLETADO'].includes(String(m.estado || '').toUpperCase())
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}>
                              {m.estado}
                            </span>
                            {m.urgencia && (
                              <span className="text-[10px] font-bold text-slate-500">Urg: {m.urgencia}</span>
                            )}
                          </div>
                          <div className="text-xs text-slate-700 whitespace-pre-wrap">{m.descripcion || 'Sin descripción'}</div>
                          <div className="text-[11px] text-slate-500 flex flex-wrap gap-3">
                            <span><i className="fa-regular fa-calendar mr-1"></i>{fmtFecha(m.fechaEvento)}</span>
                            {m.odometroKm != null && <span><i className="fa-solid fa-gauge mr-1"></i>{Number(m.odometroKm).toLocaleString('es-VE')} Km</span>}
                            {m.tallerOMecanico && <span><i className="fa-solid fa-user-gear mr-1"></i>{m.tallerOMecanico}</span>}
                            {m.choferNombre && <span><i className="fa-solid fa-user mr-1"></i>Reportó: {m.choferNombre}</span>}
                            <span className="font-mono font-bold text-emerald-700">${Number(m.costoTotalUSD || 0).toFixed(2)}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {m.fotoUrl && (
                            <button
                              type="button"
                              onClick={() => setLightbox({ src: m.fotoUrl!, title: `Foto Avería — ${m.titulo}` })}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 text-[11px] font-extrabold cursor-pointer inline-flex items-center gap-1"
                            >
                              <i className="fa-solid fa-camera"></i> Avería
                            </button>
                          )}
                          {m.fotoSolucionUrl && (
                            <button
                              type="button"
                              onClick={() => setLightbox({ src: m.fotoSolucionUrl!, title: `Foto Reparación — ${m.titulo}` })}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 text-[11px] font-extrabold cursor-pointer inline-flex items-center gap-1"
                            >
                              <i className="fa-solid fa-screwdriver-wrench"></i> Reparación
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB 2: COMBUSTIBLE */}
              {tab === 'combustible' && (
                <div className="space-y-2.5">
                  {exp.combustible.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      Este camión no tiene cargas de combustible registradas.
                    </div>
                  ) : (
                    exp.combustible.map((f) => {
                      const esExterna = String(f.origenCombustible || '').toUpperCase() === 'BOMBA_EXTERNA';
                      return (
                        <div key={f.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-black font-mono text-sky-700">
                                {Number(f.litros || 0).toLocaleString('es-VE')} L {f.tipoCombustible}
                              </span>
                              <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                                esExterna
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-sky-50 text-sky-700 border-sky-200'
                              }`}>
                                {esExterna ? '⛽ Bomba Externa' : '🏭 Tanque Interno'}
                              </span>
                              {f.costoTotalUSD != null && f.costoTotalUSD > 0 && (
                                <span className="text-xs font-extrabold font-mono text-emerald-700">
                                  ${Number(f.costoTotalUSD).toFixed(2)}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 flex flex-wrap gap-3">
                              <span><i className="fa-regular fa-calendar mr-1"></i>{fmtFecha(f.fecha)}</span>
                              {f.odometroKm != null && f.odometroKm > 0 && <span><i className="fa-solid fa-gauge mr-1"></i>{Number(f.odometroKm).toLocaleString('es-VE')} Km</span>}
                              {f.estacion && <span><i className="fa-solid fa-location-dot mr-1"></i>{f.estacion}</span>}
                              {f.observaciones && <span>{f.observaciones}</span>}
                            </div>
                          </div>
                          {f.fotoUrl && (
                            <button
                              type="button"
                              onClick={() => setLightbox({ src: f.fotoUrl!, title: `Comprobante Combustible — ${fmtFecha(f.fecha)} (${f.litros} L)` })}
                              className="px-2.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 text-[11px] font-extrabold cursor-pointer inline-flex items-center gap-1 shrink-0"
                            >
                              <i className="fa-solid fa-image"></i> Ver Recibo
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* TAB 3: REPUESTOS */}
              {tab === 'repuestos' && (
                <div className="space-y-2">
                  {exp.repuestos.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      Este camión no tiene entregas de repuestos o lubricantes registradas.
                    </div>
                  ) : (
                    exp.repuestos.map((r) => (
                      <div key={r.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <div className="font-extrabold text-slate-800">{r.repuestoNombre || `Repuesto #${r.repuestoId}`}</div>
                          <div className="text-[11px] text-slate-500">
                            {fmtFecha(r.fecha)} • {r.tipoMovimiento} {r.observaciones ? `• ${r.observaciones}` : ''}
                          </div>
                        </div>
                        <div className="text-right font-mono">
                          <div className="font-black text-slate-900">x{r.cantidad}</div>
                          <div className="text-[11px] text-emerald-700 font-bold">
                            ${(Number(r.cantidad || 0) * Number(r.costoUnitarioUSD || 0)).toFixed(2)}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB 4: GALERÍA DE FOTOS */}
              {tab === 'fotos' && (
                galeriaFotos.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">
                    No hay fotos de evidencia adjuntas para este camión aún.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {galeriaFotos.map((foto, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setLightbox({ src: foto.src, title: `${foto.titulo} (${foto.subtitulo})` })}
                        className="text-left rounded-xl border border-slate-200 overflow-hidden bg-slate-50 hover:border-indigo-400 transition-all cursor-pointer p-0"
                      >
                        <img src={foto.src} alt={foto.titulo} className="w-full h-32 object-cover block" />
                        <div className="p-2">
                          <div className="text-[11px] font-extrabold text-slate-800 truncate">{foto.titulo}</div>
                          <div className="text-[10px] text-slate-500 truncate">{foto.subtitulo}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )
              )}
            </>
          )}
        </div>
      </div>

      {lightbox && (
        <ImagenLightboxModal
          src={lightbox.src}
          title={lightbox.title}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>,
    document.body
  );
};
