import React, { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  examenesLecheApi,
  LACTOSCAN_FIELDS,
  evaluarValorContraParametro,
  comprimirImagenArchivo,
  type ExamenLecheDto,
  type GuardarExamenLecheDto,
  type ParametroCalidadLecheDto,
} from '@/api/examenesLeche.api';
import { catalogosApi } from '@/api/catalogos.api';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import { ChoferSelect, CamionSelect } from '@/components/selectors';
import { useAuthStore } from '@/stores/authStore';

export interface ExamenLecheModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
  examenEditar?: ExamenLecheDto | null;
  defaults?: {
    nivelPrueba?: 'TICKET' | 'FINCA';
    controlRutaId?: number | null;
    controlCompaniaId?: number | null;
    rutaRecoleccionId?: number | null;
    fincaId?: number | null;
    fincaNombre?: string | null;
    choferId?: number | null;
    camionId?: number | null;
    litrosAsociados?: number | null;
    fecha?: string;
    tipoLeche?: string;
    fincasTicket?: Array<{
      fincaId: number;
      nombre: string;
      litros: number;
      tipoLeche?: string;
      rutaRecoleccionId?: number | null;
    }>;
  };
  bloquearContexto?: boolean;
}

const getTodayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const inputCls =
  'w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition';
const labelCls = 'block text-xs font-bold text-slate-700 mb-1';

export const ExamenLecheModal: React.FC<ExamenLecheModalProps> = ({
  isOpen,
  onClose,
  onSaved,
  examenEditar,
  defaults,
  bloquearContexto = false,
}) => {
  const hasBufala = useAuthStore((s) => s.hasTenantModule('MOD_LECHE_BUFALA'));

  const [form, setForm] = useState<GuardarExamenLecheDto>({
    fecha: getTodayIso(),
    nivelPrueba: 'TICKET',
    tipoLeche: 'VACA',
    resultado: 'APROBADA',
    equipo: 'Lactoscan S50',
  });
  const [leyendoOcr, setLeyendoOcr] = useState(false);

  const { data: parametroPrincipal } = useQuery<ParametroCalidadLecheDto | null>({
    queryKey: ['parametro-calidad-principal'],
    queryFn: () => examenesLecheApi.getParametroPrincipal(),
    enabled: isOpen,
  });

  const { data: fincas = [] } = useQuery({
    queryKey: ['fincas-selector-calidad'],
    queryFn: () => catalogosApi.getFincas(true),
    enabled: isOpen,
  });

  useEffect(() => {
    if (!isOpen) return;
    if (examenEditar) {
      setForm({
        fecha: examenEditar.fecha ? examenEditar.fecha.substring(0, 10) : getTodayIso(),
        horaPrueba: examenEditar.horaPrueba || '',
        nivelPrueba: (examenEditar.nivelPrueba as 'TICKET' | 'FINCA') || 'TICKET',
        controlRutaId: examenEditar.controlRutaId ?? null,
        controlCompaniaId: examenEditar.controlCompaniaId ?? null,
        rutaRecoleccionId: examenEditar.rutaRecoleccionId ?? null,
        fincaId: examenEditar.fincaId ?? null,
        camionId: examenEditar.camionId ?? null,
        choferId: examenEditar.choferId ?? null,
        litrosAsociados: examenEditar.litrosAsociados ?? null,
        tipoLeche: examenEditar.tipoLeche || 'VACA',
        equipo: examenEditar.equipo || 'Lactoscan S50',
        numeroSerial: examenEditar.numeroSerial || '',
        calibracion: examenEditar.calibracion || '',
        grasaPct: examenEditar.grasaPct ?? null,
        sngPct: examenEditar.sngPct ?? null,
        densidad: examenEditar.densidad ?? null,
        lactosaPct: examenEditar.lactosaPct ?? null,
        salesPct: examenEditar.salesPct ?? null,
        proteinaPct: examenEditar.proteinaPct ?? null,
        solidosTotalesPct: examenEditar.solidosTotalesPct ?? null,
        aguaAdicionadaPct: examenEditar.aguaAdicionadaPct ?? null,
        temperaturaC: examenEditar.temperaturaC ?? null,
        puntoCongelacion: examenEditar.puntoCongelacion ?? null,
        ph: examenEditar.ph ?? null,
        conductividad: examenEditar.conductividad ?? null,
        resultado: examenEditar.resultado || 'APROBADA',
        imagenExamen: examenEditar.imagenExamen ?? null,
        imagenRecibo: examenEditar.imagenRecibo ?? null,
        observacion: examenEditar.observacion || '',
      });
    } else {
      setForm({
        fecha: defaults?.fecha ? defaults.fecha.substring(0, 10) : getTodayIso(),
        horaPrueba: new Date().toTimeString().substring(0, 8),
        nivelPrueba: defaults?.nivelPrueba || (defaults?.fincaId ? 'FINCA' : 'TICKET'),
        controlRutaId: defaults?.controlRutaId ?? null,
        controlCompaniaId: defaults?.controlCompaniaId ?? null,
        rutaRecoleccionId: defaults?.rutaRecoleccionId ?? null,
        fincaId: defaults?.fincaId ?? null,
        camionId: defaults?.camionId ?? null,
        choferId: defaults?.choferId ?? null,
        litrosAsociados: defaults?.litrosAsociados ?? null,
        tipoLeche: defaults?.tipoLeche || 'VACA',
        equipo: 'Lactoscan S50',
        numeroSerial: '',
        calibracion: '',
        resultado: 'APROBADA',
        imagenExamen: null,
        imagenRecibo: null,
        observacion: '',
      });
    }
  }, [isOpen, examenEditar, defaults]);

  const guardarMutation = useMutation({
    mutationFn: (payload: GuardarExamenLecheDto) =>
      examenEditar
        ? examenesLecheApi.actualizarExamen(examenEditar.id, payload)
        : examenesLecheApi.crearExamen(payload),
    onSuccess: (res) => {
      toast.success(res.message || 'Examen de leche guardado exitosamente');
      onSaved?.();
      onClose();
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || 'Error al guardar examen de leche');
    },
  });

  if (!isOpen) return null;

  const handleImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'imagenExamen' | 'imagenRecibo'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await comprimirImagenArchivo(file);
      setForm((prev) => ({ ...prev, [field]: compressed }));
    } catch (err: any) {
      toast.error(err?.message || 'Error al procesar imagen');
    }
  };

  const handleLeerOcr = async () => {
    if (!form.imagenExamen) {
      toast.warning('Primero sube o toma la foto del ticket Lactoscan.');
      return;
    }
    setLeyendoOcr(true);
    try {
      const res = await examenesLecheApi.leerTicketLactoscanOcr(form.imagenExamen);
      if (res.exito) {
        setForm((prev) => ({
          ...prev,
          horaPrueba: res.horaPrueba || prev.horaPrueba,
          equipo: res.equipo || prev.equipo,
          numeroSerial: res.numeroSerial || prev.numeroSerial,
          calibracion: res.calibracion || prev.calibracion,
          tipoLeche: res.tipoLecheDetectado || prev.tipoLeche,
          grasaPct: res.grasaPct ?? prev.grasaPct,
          sngPct: res.sngPct ?? prev.sngPct,
          densidad: res.densidad ?? prev.densidad,
          lactosaPct: res.lactosaPct ?? prev.lactosaPct,
          salesPct: res.salesPct ?? prev.salesPct,
          proteinaPct: res.proteinaPct ?? prev.proteinaPct,
          solidosTotalesPct: res.solidosTotalesPct ?? prev.solidosTotalesPct,
          aguaAdicionadaPct: res.aguaAdicionadaPct ?? prev.aguaAdicionadaPct,
          temperaturaC: res.temperaturaC ?? prev.temperaturaC,
          puntoCongelacion: res.puntoCongelacion ?? prev.puntoCongelacion,
          ph: res.ph ?? prev.ph,
          conductividad: res.conductividad ?? prev.conductividad,
        }));
        toast.success(res.mensaje || 'Ticket Lactoscan leído con IA');
      } else {
        toast.info(res.mensaje || 'No se pudo leer automáticamente; ingresa los campos manualmente.');
      }
    } catch {
      toast.error('Error al consultar OCR de Lactoscan.');
    } finally {
      setLeyendoOcr(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (form.nivelPrueba === 'FINCA' && !form.fincaId) {
      toast.error('Debe seleccionar una finca para un examen a nivel de FINCA.');
      return;
    }
    guardarMutation.mutate(form);
  };

  const alertasDetectadas = LACTOSCAN_FIELDS.filter((f) => {
    const val = form[f.key] as number | null | undefined;
    return evaluarValorContraParametro(val, parametroPrincipal, f.minKey, f.maxKey).estado === 'alerta';
  });

  return (
    <div
      className="fixed inset-0 flex items-center justify-center p-3 overflow-y-auto"
      style={{ zIndex: 10050, background: 'rgba(15, 23, 42, 0.72)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-2xl shadow-2xl border border-slate-200 bg-white text-slate-900 overflow-hidden my-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header limpio y nítido */}
        <div className="px-5 py-4 bg-gradient-to-r from-indigo-700 via-blue-700 to-cyan-600 text-white flex items-center justify-between">
          <div>
            <h3 className="text-base font-black flex items-center gap-2">
              <i className="fa-solid fa-flask-vial"></i>
              {examenEditar ? `Editar Examen de Leche #${examenEditar.id}` : 'Examen de Calidad de Leche (Lactoscan S50)'}
            </h3>
            <p className="text-xs text-blue-100 mt-0.5 font-medium">
              {form.controlRutaId
                ? `Ticket #${form.controlRutaId} • Modo ${form.nivelPrueba === 'FINCA' ? 'Finca Individual' : 'Ticket / Camión'}`
                : 'Selecciona si la prueba corresponde a Ticket general o a una Finca'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/20 hover:bg-white/30 flex items-center justify-center text-white transition"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto bg-white">
          {/* Selector prominente: TICKET vs FINCA */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="text-xs font-black text-slate-800 uppercase tracking-wide block">
                Tipo de Prueba *
              </span>
              <span className="text-[11px] text-slate-500">
                Elige si el análisis es del camión completo (Ticket) o de una finca específica
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:w-80">
              <button
                type="button"
                onClick={() =>
                  setForm((p) => ({
                    ...p,
                    nivelPrueba: 'TICKET',
                    fincaId: null,
                    rutaRecoleccionId: null,
                    litrosAsociados: defaults?.litrosAsociados ?? p.litrosAsociados,
                  }))
                }
                className={`px-3 py-2 rounded-xl text-xs font-extrabold border transition flex items-center justify-center gap-1.5 ${
                  form.nivelPrueba !== 'FINCA'
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <i className="fa-solid fa-truck"></i>
                <span>TICKET</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const ticketFincas = defaults?.fincasTicket || [];
                  const pre =
                    ticketFincas.find((f) => f.fincaId === form.fincaId) ||
                    (ticketFincas.length === 1 ? ticketFincas[0] : null);
                  setForm((p) => ({
                    ...p,
                    nivelPrueba: 'FINCA',
                    fincaId: pre ? pre.fincaId : null,
                    rutaRecoleccionId: pre ? (pre.rutaRecoleccionId ?? null) : null,
                    litrosAsociados: pre ? pre.litros : (ticketFincas.length > 0 ? null : p.litrosAsociados),
                    tipoLeche: pre?.tipoLeche || p.tipoLeche,
                  }));
                }}
                className={`px-3 py-2 rounded-xl text-xs font-extrabold border transition flex items-center justify-center gap-1.5 ${
                  form.nivelPrueba === 'FINCA'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <i className="fa-solid fa-cow"></i>
                <span>FINCA</span>
              </button>
            </div>
          </div>

          {/* Alerta parámetro principal */}
          {parametroPrincipal && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl text-xs border bg-indigo-50 border-indigo-200">
              <span className="font-bold text-indigo-900">
                <i className="fa-solid fa-shield-check mr-1.5 text-indigo-600"></i>
                Parámetro Principal: <strong>{parametroPrincipal.nombre}</strong>
              </span>
              {alertasDetectadas.length > 0 ? (
                <span className="px-2.5 py-0.5 rounded-full font-bold bg-rose-100 text-rose-700 border border-rose-200">
                  <i className="fa-solid fa-triangle-exclamation mr-1"></i>
                  {alertasDetectadas.length} fuera de rango
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-700 border border-emerald-200">
                  <i className="fa-solid fa-check mr-1"></i>
                  Dentro de parámetros
                </span>
              )}
            </div>
          )}

          {/* Fila 1: Contexto del Examen */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className={labelCls}>Fecha</label>
              <input
                type="date"
                value={form.fecha || ''}
                onChange={(e) => setForm((p) => ({ ...p, fecha: e.target.value }))}
                className={inputCls}
              />
            </div>

            <div>
              <label className={labelCls}>Hora Prueba</label>
              <input
                type="text"
                placeholder="01:48:57"
                value={form.horaPrueba || ''}
                onChange={(e) => setForm((p) => ({ ...p, horaPrueba: e.target.value }))}
                className={inputCls}
              />
            </div>

            <div>
              <label className={labelCls}>Resultado</label>
              <SearchableSelect
                value={form.resultado || 'APROBADA'}
                onChange={(val) => setForm((p) => ({ ...p, resultado: String(val || 'APROBADA') }))}
                options={[
                  { value: 'APROBADA', label: 'APROBADA' },
                  { value: 'OBSERVADA', label: 'OBSERVADA' },
                  { value: 'ACIDA', label: 'ÁCIDA' },
                  { value: 'RECHAZADA', label: 'RECHAZADA' },
                ]}
              />
            </div>

            <div>
              <label className={labelCls}>Litros Asociados</label>
              <input
                type="number"
                placeholder="Litros"
                value={form.litrosAsociados ?? ''}
                onChange={(e) =>
                  setForm((p) => ({ ...p, litrosAsociados: e.target.value ? Number(e.target.value) : null }))
                }
                className={inputCls}
              />
            </div>
          </div>

          {/* Fila 2: Finca (si es FINCA) / Ticket / Chofer / Camión / Tipo Leche */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            {form.nivelPrueba === 'FINCA' && (
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-700">Finca *</label>
                  {defaults?.fincasTicket && defaults.fincasTicket.length > 0 && (
                    <span className="text-[10.5px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                      Solo fincas del Ticket #{form.controlRutaId} ({defaults.fincasTicket.length})
                    </span>
                  )}
                </div>
                <SearchableSelect
                  value={form.fincaId ? String(form.fincaId) : ''}
                  onChange={(val) => {
                    const idNum = val ? Number(val) : null;
                    const matchTicket = (defaults?.fincasTicket || []).find((ft) => ft.fincaId === idNum);
                    setForm((p) => ({
                      ...p,
                      fincaId: idNum,
                      rutaRecoleccionId: matchTicket ? (matchTicket.rutaRecoleccionId ?? p.rutaRecoleccionId) : p.rutaRecoleccionId,
                      litrosAsociados: matchTicket ? matchTicket.litros : p.litrosAsociados,
                      tipoLeche: matchTicket?.tipoLeche || p.tipoLeche,
                    }));
                  }}
                  options={
                    defaults?.fincasTicket && defaults.fincasTicket.length > 0
                      ? defaults.fincasTicket.map((ft) => ({
                          value: String(ft.fincaId),
                          label: `${ft.nombre} — ${Number(ft.litros || 0).toLocaleString()} L (${ft.tipoLeche || 'VACA'})`,
                        }))
                      : fincas.map((f: any) => ({ value: String(f.id), label: f.nombre }))
                  }
                  placeholder="Seleccionar finca del ticket..."
                  searchPlaceholder="Buscar finca..."
                />
              </div>
            )}

            <div>
              <label className={labelCls}>N° Ticket (Opcional)</label>
              <input
                type="number"
                placeholder="Ej. 1045"
                value={form.controlRutaId ?? ''}
                onChange={(e) =>
                  setForm((p) => ({ ...p, controlRutaId: e.target.value ? Number(e.target.value) : null }))
                }
                disabled={bloquearContexto && !!defaults?.controlRutaId}
                className={inputCls}
              />
            </div>

            {form.nivelPrueba !== 'FINCA' && (
              <>
                <div>
                  <label className={labelCls}>Chofer</label>
                  <ChoferSelect
                    value={form.choferId ? String(form.choferId) : ''}
                    onChange={(val) => setForm((p) => ({ ...p, choferId: val ? Number(val) : null }))}
                    placeholder="Seleccionar chofer..."
                  />
                </div>
                <div>
                  <label className={labelCls}>Camión</label>
                  <CamionSelect
                    value={form.camionId ? String(form.camionId) : ''}
                    onChange={(val) => setForm((p) => ({ ...p, camionId: val ? Number(val) : null }))}
                    placeholder="Seleccionar camión..."
                  />
                </div>
              </>
            )}

            {hasBufala && (
              <div>
                <label className={labelCls}>Tipo de Leche</label>
                <SearchableSelect
                  value={form.tipoLeche || 'VACA'}
                  onChange={(val) => setForm((p) => ({ ...p, tipoLeche: String(val || 'VACA') }))}
                  options={[
                    { value: 'VACA', label: 'Vaca' },
                    { value: 'BUFALA', label: 'Búfala' },
                  ]}
                />
              </div>
            )}
          </div>

          {/* Bloque Foto Examen Lactoscan (la foto del recibo se adjunta al Ticket, no al examen) */}
          <div className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/40 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wide text-indigo-700">
                <i className="fa-solid fa-file-medical mr-1.5"></i>Imagen Examen Lactoscan (Opcional)
              </span>
              {form.imagenExamen && (
                <button
                  type="button"
                  onClick={handleLeerOcr}
                  disabled={leyendoOcr}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-60 flex items-center gap-1.5"
                >
                  <i className={`fa-solid ${leyendoOcr ? 'fa-spinner fa-spin' : 'fa-wand-magic-sparkles'}`}></i>
                  {leyendoOcr ? 'Leyendo...' : 'Auto-llenar IA'}
                </button>
              )}
            </div>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => handleImageUpload(e, 'imagenExamen')}
              className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-indigo-600 file:text-white hover:file:bg-indigo-500 cursor-pointer"
            />
            {form.imagenExamen && (
              <div className="relative">
                <img
                  src={form.imagenExamen}
                  alt="Examen Lactoscan"
                  className="w-full h-36 object-contain rounded-lg bg-white border border-slate-200"
                />
                <button
                  type="button"
                  onClick={() => setForm((p) => ({ ...p, imagenExamen: '' }))}
                  className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-rose-600 text-white text-xs flex items-center justify-center shadow"
                  title="Quitar imagen"
                >
                  <i className="fa-solid fa-trash"></i>
                </button>
              </div>
            )}
          </div>

          {/* Metadatos Equipo */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className={labelCls}>Equipo</label>
              <input
                type="text"
                placeholder="Lactoscan S50"
                value={form.equipo || ''}
                onChange={(e) => setForm((p) => ({ ...p, equipo: e.target.value }))}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Número Serial</label>
              <input
                type="text"
                placeholder="048680"
                value={form.numeroSerial || ''}
                onChange={(e) => setForm((p) => ({ ...p, numeroSerial: e.target.value }))}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Calibración</label>
              <input
                type="text"
                placeholder="Calibr 1 Vaca"
                value={form.calibracion || ''}
                onChange={(e) => setForm((p) => ({ ...p, calibracion: e.target.value }))}
                className={inputCls}
              />
            </div>
          </div>

          {/* 12 Campos Lactoscan S50 */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
            <h4 className="text-xs font-black uppercase tracking-wider mb-3 text-slate-800">
              <i className="fa-solid fa-vials mr-1.5 text-cyan-600"></i>
              Resultados de Laboratorio (12 Parámetros Lactoscan S50)
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {LACTOSCAN_FIELDS.map((field) => {
                const val = form[field.key] as number | null | undefined;
                const evalRes = evaluarValorContraParametro(val, parametroPrincipal, field.minKey, field.maxKey);
                const borderClass =
                  evalRes.estado === 'alerta'
                    ? 'border-rose-500 ring-1 ring-rose-400 bg-rose-50'
                    : evalRes.estado === 'ok'
                      ? 'border-emerald-500 bg-emerald-50/40'
                      : 'border-slate-300 bg-white';

                return (
                  <div key={String(field.key)}>
                    <label className="flex items-center justify-between text-[11px] font-bold text-slate-700 mb-1">
                      <span className="truncate">{field.label} {field.unit ? `(${field.unit})` : ''}</span>
                      {evalRes.estado === 'alerta' && (
                        <i className="fa-solid fa-triangle-exclamation text-rose-500 ml-1" title={`Fuera de rango (${evalRes.rangoTexto})`}></i>
                      )}
                    </label>
                    <input
                      type="number"
                      step={field.step}
                      placeholder={evalRes.rangoTexto || '0.00'}
                      value={val ?? ''}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          [field.key]: e.target.value === '' ? null : Number(e.target.value),
                        }))
                      }
                      className={`w-full px-2.5 py-1.5 rounded-lg border text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 ${borderClass}`}
                    />
                    {evalRes.rangoTexto && (
                      <div className="text-[10px] text-slate-500 mt-0.5 font-medium">Rango: {evalRes.rangoTexto}</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Observación */}
          <div>
            <label className={labelCls}>Observación</label>
            <textarea
              rows={2}
              placeholder="Notas adicionales de laboratorio o recepción..."
              value={form.observacion || ''}
              onChange={(e) => setForm((p) => ({ ...p, observacion: e.target.value }))}
              className={inputCls}
            />
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-sm font-bold border border-slate-300 text-slate-700 bg-white hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardarMutation.isPending}
              className="px-5 py-2 rounded-xl text-sm font-extrabold bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg disabled:opacity-60 flex items-center gap-2"
            >
              <i className={`fa-solid ${guardarMutation.isPending ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`}></i>
              {guardarMutation.isPending ? 'Guardando...' : 'Guardar Examen'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
