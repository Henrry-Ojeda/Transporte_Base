import React, { useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  TrendingUp,
  TrendingDown,
  FlaskConical,
  AlertTriangle,
  CheckCircle2,
  Droplets,
  Calendar,
} from 'lucide-react';
import type { ExamenLecheDto } from '@/api/examenesLeche.api';

export interface FincaCalidadResumen {
  totalPruebas: number;
  fueraDeRangoCount: number;
  conAguaCount: number;
  grasaProm: number | null;
  proteinaProm: number | null;
  densidadProm: number | null;
  aguaProm: number | null;
}

export interface FincaEvolucionModalData {
  fincaId: number;
  fincaNombre: string;
  propietario: string;
  rutaNombre: string;
  promedioQ1: number;
  promedioQ2: number;
  variacionLitros: number;
  variacionPorcentaje: number;
  tendencia: 'SUBE' | 'BAJA' | 'ESTABLE';
  diagnostico: string;
  alertas: string[];
  calidad?: FincaCalidadResumen;
}

export interface DiaRecoleccionItem {
  fecha: string; // YYYY-MM-DD
  litros: number;
}

interface TendenciaFincaModalProps {
  finca: FincaEvolucionModalData;
  fechaInicio: string;
  fechaFin: string;
  etiquetaP1: string;
  etiquetaP2: string;
  hasCalidad: boolean;
  recoleccionesDiarias: DiaRecoleccionItem[];
  examenes: ExamenLecheDto[];
  onClose: () => void;
}

const fmtFechaCorta = (iso: string) => {
  const parts = String(iso || '').split('T')[0].split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
};

const fmtNum = (val: number | null | undefined, dec = 2) => {
  if (val == null || Number.isNaN(Number(val))) return '—';
  return Number(val).toFixed(dec);
};

export const TendenciaFincaModal: React.FC<TendenciaFincaModalProps> = ({
  finca,
  fechaInicio,
  fechaFin,
  etiquetaP1,
  etiquetaP2,
  hasCalidad,
  recoleccionesDiarias,
  examenes,
  onClose,
}) => {
  const serieOrdenada = useMemo(
    () => [...recoleccionesDiarias].sort((a, b) => a.fecha.localeCompare(b.fecha)),
    [recoleccionesDiarias]
  );

  const examenesOrdenados = useMemo(
    () =>
      [...examenes].sort((a, b) => {
        const fa = String(a.fecha || '');
        const fb = String(b.fecha || '');
        return fb.localeCompare(fa);
      }),
    [examenes]
  );

  const maxLitros = useMemo(() => {
    const m = serieOrdenada.reduce((acc, d) => Math.max(acc, d.litros), 0);
    return m > 0 ? m : 1;
  }, [serieOrdenada]);

  const totalLitrosPeriodo = useMemo(
    () => serieOrdenada.reduce((acc, d) => acc + d.litros, 0),
    [serieOrdenada]
  );

  const promedioPeriodo = serieOrdenada.length > 0 ? Math.round(totalLitrosPeriodo / serieOrdenada.length) : 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="m-0 text-base font-extrabold text-slate-900 truncate">
                {finca.fincaNombre}
              </h2>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                {finca.rutaNombre}
              </span>
              {finca.tendencia === 'SUBE' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <TrendingUp className="w-3 h-3" /> +{finca.variacionPorcentaje}%
                </span>
              )}
              {finca.tendencia === 'BAJA' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                  <TrendingDown className="w-3 h-3" /> {finca.variacionPorcentaje}%
                </span>
              )}
            </div>
            <p className="m-0 mt-1 text-xs text-slate-500 flex items-center gap-2 flex-wrap">
              <span>{finca.propietario}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                {fmtFechaCorta(fechaInicio)} al {fmtFechaCorta(fechaFin)}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer shrink-0"
            title="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* BODY */}
        <div className="p-5 overflow-y-auto space-y-5">
          {/* ALERTAS COMBINADAS */}
          {finca.alertas.length > 0 && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="text-xs text-rose-800 space-y-1">
                <div className="font-extrabold">Alertas detectadas en el período</div>
                <div className="flex flex-wrap gap-1.5">
                  {finca.alertas.map((a, idx) => (
                    <span
                      key={idx}
                      className="inline-block bg-white border border-rose-200 text-rose-700 font-bold text-[11px] px-2 py-0.5 rounded-md"
                    >
                      {a}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* KPIs VOLUMEN */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <div className="text-[10.5px] font-bold text-slate-500 uppercase truncate" title={etiquetaP1}>
                Bloque Anterior
              </div>
              <div className="text-lg font-black text-slate-900 font-mono mt-0.5">
                {finca.promedioQ1.toLocaleString()} <span className="text-[11px] font-bold text-slate-500">L/d</span>
              </div>
            </div>
            <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-3">
              <div className="text-[10.5px] font-bold text-sky-700 uppercase truncate" title={etiquetaP2}>
                Bloque Actual
              </div>
              <div className="text-lg font-black text-sky-800 font-mono mt-0.5">
                {finca.promedioQ2.toLocaleString()} <span className="text-[11px] font-bold text-sky-600">L/d</span>
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <div className="text-[10.5px] font-bold text-slate-500 uppercase">Total Recolectado</div>
              <div className="text-lg font-black text-slate-900 font-mono mt-0.5">
                {totalLitrosPeriodo.toLocaleString()} <span className="text-[11px] font-bold text-slate-500">L</span>
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <div className="text-[10.5px] font-bold text-slate-500 uppercase">Días con Entrega</div>
              <div className="text-lg font-black text-slate-900 font-mono mt-0.5">
                {serieOrdenada.length} <span className="text-[11px] font-bold text-slate-500">({promedioPeriodo.toLocaleString()} L/d)</span>
              </div>
            </div>
          </div>

          {/* GRÁFICA DE BARRAS DIARIAS DE LITROS */}
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="m-0 text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                <Droplets className="w-4 h-4 text-sky-600" />
                Evolución Diaria de Litros Recolectados
              </h3>
              <span className="text-[11px] text-slate-500 font-semibold">
                {serieOrdenada.length} día(s) con recolección
              </span>
            </div>

            {serieOrdenada.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-400">
                No hay recolecciones registradas para esta finca en el rango seleccionado.
              </div>
            ) : (
              <div className="overflow-x-auto pb-1">
                <div
                  className="flex items-end gap-2 h-40 pt-6 px-1"
                  style={{ minWidth: Math.max(420, serieOrdenada.length * 42) }}
                >
                  {serieOrdenada.map((item) => {
                    const pct = Math.max(8, Math.round((item.litros / maxLitros) * 100));
                    return (
                      <div
                        key={item.fecha}
                        className="flex-1 min-w-[34px] flex flex-col items-center justify-end h-full group"
                        title={`${item.fecha}: ${item.litros.toLocaleString()} L`}
                      >
                        <span className="text-[10px] font-extrabold text-slate-600 font-mono mb-1">
                          {item.litros.toLocaleString()}
                        </span>
                        <div
                          className="w-full max-w-[28px] rounded-t-md bg-gradient-to-t from-sky-600 to-sky-400 group-hover:from-blue-700 group-hover:to-blue-500 transition-all"
                          style={{ height: `${pct}%` }}
                        />
                        <span className="text-[10px] font-semibold text-slate-500 mt-1.5 whitespace-nowrap">
                          {fmtFechaCorta(item.fecha)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* TENDENCIA DE CALIDAD (LACTOSCAN) — SOLO SI MOD_CALIDAD_LECHE ESTÁ ACTIVO */}
          {hasCalidad && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="m-0 text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                  <FlaskConical className="w-4 h-4 text-indigo-600" />
                  Tendencia de Calidad (Lactoscan S50)
                </h3>
                {finca.calidad && finca.calidad.totalPruebas > 0 ? (
                  finca.calidad.fueraDeRangoCount > 0 || finca.calidad.conAguaCount > 0 ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                      <AlertTriangle className="w-3 h-3" />
                      {finca.calidad.fueraDeRangoCount} fuera de rango · {finca.calidad.totalPruebas} pruebas
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <CheckCircle2 className="w-3 h-3" />
                      Todas en rango ({finca.calidad.totalPruebas} pruebas)
                    </span>
                  )
                ) : (
                  <span className="text-[11px] font-semibold text-slate-400">Sin pruebas en el período</span>
                )}
              </div>

              {/* 4 PROMEDIOS CLAVE LACTOSCAN */}
              {finca.calidad && finca.calidad.totalPruebas > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Grasa Prom.</div>
                    <div className="text-base font-black text-slate-900 font-mono">
                      {finca.calidad.grasaProm != null ? `${fmtNum(finca.calidad.grasaProm)}%` : '—'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Proteína Prom.</div>
                    <div className="text-base font-black text-slate-900 font-mono">
                      {finca.calidad.proteinaProm != null ? `${fmtNum(finca.calidad.proteinaProm)}%` : '—'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Densidad Prom.</div>
                    <div className="text-base font-black text-slate-900 font-mono">
                      {fmtNum(finca.calidad.densidadProm, 2)}
                    </div>
                  </div>
                  <div
                    className={`rounded-lg border px-3 py-2 ${
                      (finca.calidad.aguaProm ?? 0) > 0
                        ? 'border-rose-300 bg-rose-50'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div
                      className={`text-[10px] font-bold uppercase ${
                        (finca.calidad.aguaProm ?? 0) > 0 ? 'text-rose-700' : 'text-slate-500'
                      }`}
                    >
                      Agua Añadida Prom.
                    </div>
                    <div
                      className={`text-base font-black font-mono ${
                        (finca.calidad.aguaProm ?? 0) > 0 ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {finca.calidad.aguaProm != null ? `${fmtNum(finca.calidad.aguaProm)}%` : '—'}
                    </div>
                  </div>
                </div>
              )}

              {/* HISTORIAL DE EXÁMENES LACTOSCAN */}
              {examenesOrdenados.length === 0 ? (
                <div className="text-center py-6 text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
                  No se registraron exámenes de calidad Lactoscan para esta finca entre {fmtFechaCorta(fechaInicio)} y {fmtFechaCorta(fechaFin)}.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 text-slate-600 text-[10.5px] uppercase font-bold border-b border-slate-200">
                        <th className="py-2 px-2.5 text-left">Fecha</th>
                        <th className="py-2 px-2 text-right">Grasa %</th>
                        <th className="py-2 px-2 text-right">Prot. %</th>
                        <th className="py-2 px-2 text-right">Dens.</th>
                        <th className="py-2 px-2 text-right">Agua %</th>
                        <th className="py-2 px-2 text-right">pH</th>
                        <th className="py-2 px-2 text-right">Temp °C</th>
                        <th className="py-2 px-2.5 text-center">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {examenesOrdenados.map((ex) => {
                        const tieneAgua = (ex.aguaAdicionadaPct ?? 0) > 0;
                        const alerta = ex.fueraDeRango || tieneAgua;
                        return (
                          <tr key={ex.id} className={alerta ? 'bg-rose-50/40' : 'hover:bg-slate-50'}>
                            <td className="py-2 px-2.5 font-semibold text-slate-800 whitespace-nowrap">
                              {fmtFechaCorta(ex.fecha)}
                              {ex.horaPrueba ? <span className="text-[10px] text-slate-400 ml-1">{ex.horaPrueba}</span> : null}
                            </td>
                            <td className="py-2 px-2 text-right font-mono">{fmtNum(ex.grasaPct)}</td>
                            <td className="py-2 px-2 text-right font-mono">{fmtNum(ex.proteinaPct)}</td>
                            <td className="py-2 px-2 text-right font-mono">{fmtNum(ex.densidad)}</td>
                            <td
                              className={`py-2 px-2 text-right font-mono font-bold ${
                                tieneAgua ? 'text-rose-700' : 'text-slate-700'
                              }`}
                            >
                              {fmtNum(ex.aguaAdicionadaPct)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono">{fmtNum(ex.ph)}</td>
                            <td className="py-2 px-2 text-right font-mono">{fmtNum(ex.temperaturaC, 1)}</td>
                            <td className="py-2 px-2.5 text-center">
                              {alerta ? (
                                <span className="inline-flex items-center gap-1 text-[10.5px] font-extrabold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                                  <AlertTriangle className="w-3 h-3" />
                                  {tieneAgua ? 'Agua' : 'Fuera rango'}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                                  <CheckCircle2 className="w-3 h-3" /> OK
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* FOOTER */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
