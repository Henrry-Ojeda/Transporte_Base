import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { finanzasApi } from '@/api/finanzas.api';
import type { TarifasViajesNominaConfigDto } from '@/types';

interface Props {
  open: boolean;
  onClose: () => void;
}

export const TarifasViajesModal: React.FC<Props> = ({ open, onClose }) => {
  const queryClient = useQueryClient();

  const { data: config, isLoading } = useQuery<TarifasViajesNominaConfigDto>({
    queryKey: ['nomina-tarifas-viajes'],
    queryFn: () => finanzasApi.getTarifasViajesDefecto(),
    enabled: open,
  });

  const [tarifaRutaDefecto, setTarifaRutaDefecto] = useState<number>(0);
  const [tarifaCompaniaDefecto, setTarifaCompaniaDefecto] = useState<number>(0);
  const [tarifasRuta, setTarifasRuta] = useState<Record<number, number>>({});
  const [tarifasCompania, setTarifasCompania] = useState<Record<number, number>>({});
  const [tabSeccion, setTabSeccion] = useState<'companias' | 'rutas'>('companias');

  useEffect(() => {
    if (!config) return;
    setTarifaRutaDefecto(Number(config.tarifaRutaDefectoUSD || 0));
    setTarifaCompaniaDefecto(Number(config.tarifaCompaniaDefectoUSD || 0));
    const mapR: Record<number, number> = {};
    (config.tarifasPorRuta || []).forEach((r) => {
      mapR[r.rutaLogisticaId] = Number(r.tarifaUSD || 0);
    });
    const mapC: Record<number, number> = {};
    (config.tarifasPorCompania || []).forEach((c) => {
      mapC[c.companiaId] = Number(c.tarifaUSD || 0);
    });
    setTarifasRuta(mapR);
    setTarifasCompania(mapC);
  }, [config]);

  const guardarMutation = useMutation({
    mutationFn: () =>
      finanzasApi.guardarTarifasViajesDefecto({
        tarifaRutaDefectoUSD: tarifaRutaDefecto,
        tarifaCompaniaDefectoUSD: tarifaCompaniaDefecto,
        tarifasPorRuta: tarifasRuta,
        tarifasPorCompania: tarifasCompania,
      }),
    onSuccess: (data) => {
      toast.success(data?.message || 'Tarifas por defecto guardadas.');
      queryClient.invalidateQueries({ queryKey: ['nomina-tarifas-viajes'] });
      queryClient.invalidateQueries({ queryKey: ['nomina-viajes-semana'] });
      onClose();
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || 'No se pudieron guardar las tarifas.');
    },
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[1060] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-[640px] bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col">
        <div className="bg-gradient-to-r from-slate-900 to-slate-800 px-5 py-4 text-white flex items-center justify-between rounded-t-2xl shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center text-base shrink-0">
              <i className="fa-solid fa-route"></i>
            </div>
            <div>
              <h3 className="m-0 text-base font-extrabold text-white">Tarifas por Defecto de Viajes</h3>
              <p className="m-0 text-xs text-slate-300">
                Costos automáticos por viaje de Ruta y por cada Compañía Destino al liquidar choferes
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white border-0 flex items-center justify-center text-base cursor-pointer"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            guardarMutation.mutate();
          }}
          className="flex flex-col flex-1 min-h-0"
        >
          <div className="p-5 overflow-y-auto space-y-4">
            {isLoading ? (
              <div className="py-10 text-center text-xs text-slate-500 font-semibold">
                <i className="fa-solid fa-spinner fa-spin mr-2"></i> Cargando tarifas configuradas...
              </div>
            ) : (
              <>
                {/* TARIFAS GENERALES POR DEFECTO */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="text-xs font-extrabold text-slate-800 uppercase tracking-wide">
                    1. Tarifas Generales por Defecto (Respaldo)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Viaje de Ruta por Defecto ($ USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={tarifaRutaDefecto || ''}
                        onChange={(e) => setTarifaRutaDefecto(Number(e.target.value) || 0)}
                        placeholder="Ej: 15.00"
                        className="form-input w-full h-10 font-mono font-extrabold text-sky-700 rounded-lg"
                      />
                      <span className="text-[10.5px] text-slate-500">
                        Se usa si la ruta o el chofer no tienen monto específico
                      </span>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Viaje a Compañía por Defecto ($ USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={tarifaCompaniaDefecto || ''}
                        onChange={(e) => setTarifaCompaniaDefecto(Number(e.target.value) || 0)}
                        placeholder="Ej: 25.00"
                        className="form-input w-full h-10 font-mono font-extrabold text-amber-700 rounded-lg"
                      />
                      <span className="text-[10.5px] text-slate-500">
                        Se usa si la compañía no tiene monto específico abajo
                      </span>
                    </div>
                  </div>
                </div>

                {/* TARIFAS ESPECÍFICAS POR COMPAÑÍA O POR RUTA */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wide">
                      2. Tarifas Específicas (Opcional — prioridad alta)
                    </span>
                    <div className="inline-flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setTabSeccion('companias')}
                        className={`px-3 py-1 rounded-md text-xs font-bold border-0 cursor-pointer transition-colors ${
                          tabSeccion === 'companias'
                            ? 'bg-white text-amber-800 shadow-2xs'
                            : 'bg-transparent text-slate-600'
                        }`}
                      >
                        Por Compañía ({config?.tarifasPorCompania?.length || 0})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTabSeccion('rutas')}
                        className={`px-3 py-1 rounded-md text-xs font-bold border-0 cursor-pointer transition-colors ${
                          tabSeccion === 'rutas'
                            ? 'bg-white text-sky-800 shadow-2xs'
                            : 'bg-transparent text-slate-600'
                        }`}
                      >
                        Por Ruta ({config?.tarifasPorRuta?.length || 0})
                      </button>
                    </div>
                  </div>

                  {tabSeccion === 'companias' ? (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-[240px] overflow-y-auto">
                      {(config?.tarifasPorCompania || []).length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-400">
                          No hay compañías activas registradas.
                        </div>
                      ) : (
                        (config?.tarifasPorCompania || []).map((c) => (
                          <div
                            key={c.companiaId}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-50/70"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold text-slate-800 truncate">{c.nombre}</div>
                              <div className="text-[10.5px] text-slate-400">
                                {tarifasCompania[c.companiaId] > 0
                                  ? 'Tarifa específica activa'
                                  : `Usa tarifa defecto ($${tarifaCompaniaDefecto.toFixed(2)})`}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-xs font-bold text-slate-400">$</span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={tarifasCompania[c.companiaId] || ''}
                                onChange={(e) =>
                                  setTarifasCompania((prev) => ({
                                    ...prev,
                                    [c.companiaId]: Number(e.target.value) || 0,
                                  }))
                                }
                                placeholder={tarifaCompaniaDefecto > 0 ? tarifaCompaniaDefecto.toFixed(2) : '0.00'}
                                className="form-input w-24 h-8 text-xs font-mono font-extrabold text-amber-800 text-right rounded-lg"
                              />
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-[240px] overflow-y-auto">
                      {(config?.tarifasPorRuta || []).length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-400">
                          No hay rutas logísticas activas registradas.
                        </div>
                      ) : (
                        (config?.tarifasPorRuta || []).map((r) => (
                          <div
                            key={r.rutaLogisticaId}
                            className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-50/70"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold text-slate-800 truncate">{r.nombre}</div>
                              <div className="text-[10.5px] text-slate-400">
                                {tarifasRuta[r.rutaLogisticaId] > 0
                                  ? 'Tarifa específica activa'
                                  : `Usa tarifa defecto ($${tarifaRutaDefecto.toFixed(2)})`}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-xs font-bold text-slate-400">$</span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={tarifasRuta[r.rutaLogisticaId] || ''}
                                onChange={(e) =>
                                  setTarifasRuta((prev) => ({
                                    ...prev,
                                    [r.rutaLogisticaId]: Number(e.target.value) || 0,
                                  }))
                                }
                                placeholder={tarifaRutaDefecto > 0 ? tarifaRutaDefecto.toFixed(2) : '0.00'}
                                className="form-input w-24 h-8 text-xs font-mono font-extrabold text-sky-800 text-right rounded-lg"
                              />
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 rounded-b-2xl flex justify-end gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardarMutation.isPending || isLoading}
              className="h-9 px-5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 border-0 cursor-pointer disabled:opacity-60"
            >
              <i className="fa-solid fa-floppy-disk"></i>
              {guardarMutation.isPending ? 'Guardando...' : 'Guardar Tarifas por Defecto'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
