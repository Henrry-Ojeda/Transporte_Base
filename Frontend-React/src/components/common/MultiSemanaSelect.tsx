import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, Check, ChevronDown, Search, X, Layers } from 'lucide-react';
import type { CicloSemanalDto } from '@/types';

const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const MESES_LARGOS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

const parseYmd = (iso?: string | null): string => {
  if (!iso) return '';
  return String(iso).split('T')[0];
};

const fmtDMY = (iso?: string | null): string => {
  const ymd = parseYmd(iso);
  const p = ymd.split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : ymd || '-';
};

const fmtDM = (iso?: string | null): string => {
  const ymd = parseYmd(iso);
  const p = ymd.split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}` : ymd || '-';
};

export const getShortCicloLabel = (c: CicloSemanalDto): string => {
  const raw = String(c.codigo || '').trim();
  if (!raw) return `Semana ${c.numeroSemana}`;
  const idx = raw.indexOf('(');
  return idx > 0 ? raw.slice(0, idx).trim() : raw;
};

/**
 * Asigna una semana a su mes operativo usando su fecha media (convención ISO-8601),
 * evitando que una semana con 1 día del mes anterior caiga en el mes equivocado.
 */
export const getCicloMonthMeta = (c: CicloSemanalDto): { key: string; year: number; month: number; label: string; searchName: string } => {
  const iniStr = parseYmd(c.fechaInicio);
  const finStr = parseYmd(c.fechaFin) || iniStr;
  const parseLocal = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y || 2026, (m || 1) - 1, d || 1);
  };
  const dIni = parseLocal(iniStr);
  const dFin = parseLocal(finStr);
  const mid = new Date(Math.round((dIni.getTime() + dFin.getTime()) / 2));
  const year = mid.getFullYear();
  const month = mid.getMonth(); // 0..11
  return {
    key: `${year}-${String(month + 1).padStart(2, '0')}`,
    year,
    month,
    label: `${MESES_CORTOS[month]} ${year}`,
    searchName: `${MESES_LARGOS[month]} ${MESES_CORTOS[month].toLowerCase()} ${year}`,
  };
};

export interface MultiSemanaSelectProps {
  ciclos: CicloSemanalDto[];
  selectedIds: number[];
  onChange: (ids: number[]) => void;
  fechaDesde?: string;
  fechaHasta?: string;
  className?: string;
}

export const MultiSemanaSelect: React.FC<MultiSemanaSelectProps> = ({
  ciclos,
  selectedIds,
  onChange,
  fechaDesde,
  fechaHasta,
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [dropUp, setDropUp] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Ciclos ordenados del más reciente al más antiguo por fechaInicio/id
  const ciclosOrdenados = useMemo(() => {
    return [...ciclos].sort((a, b) => {
      const da = parseYmd(a.fechaInicio);
      const db = parseYmd(b.fechaInicio);
      if (da !== db) return db.localeCompare(da);
      return Number(b.id) - Number(a.id);
    });
  }, [ciclos]);

  const cicloActivo = useMemo(
    () => ciclosOrdenados.find((c) => String(c.estado || '').toUpperCase() === 'ABIERTO') || ciclosOrdenados[0],
    [ciclosOrdenados]
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const selectedCiclosCrono = useMemo(() => {
    return ciclos
      .filter((c) => selectedSet.has(c.id))
      .sort((a, b) => parseYmd(a.fechaInicio).localeCompare(parseYmd(b.fechaInicio)));
  }, [ciclos, selectedSet]);

  // Agrupación dinámica de meses disponibles según las semanas existentes en BD
  const mesesDisponibles = useMemo(() => {
    const map = new Map<string, { key: string; label: string; ids: number[] }>();
    for (const c of ciclosOrdenados) {
      const meta = getCicloMonthMeta(c);
      const existing = map.get(meta.key);
      if (!existing) {
        map.set(meta.key, { key: meta.key, label: meta.label, ids: [c.id] });
      } else {
        existing.ids.push(c.id);
      }
    }
    return Array.from(map.values()).slice(0, 8);
  }, [ciclosOrdenados]);

  const filteredCiclos = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return ciclosOrdenados;
    return ciclosOrdenados.filter((c) => {
      const meta = getCicloMonthMeta(c);
      const haystack = `${c.codigo || ''} semana ${c.numeroSemana} ${fmtDMY(c.fechaInicio)} ${fmtDMY(c.fechaFin)} ${meta.searchName} ${c.estado || ''}`.toLowerCase();
      return haystack.includes(term);
    });
  }, [ciclosOrdenados, search]);

  const updateMenuPosition = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const panelWidth = Math.min(370, vw - 16);
    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < 280 && spaceAbove > spaceBelow + 40;
    const maxHeight = Math.max(240, Math.min(440, openUp ? spaceAbove : spaceBelow));
    const left = Math.max(8, Math.min(rect.left, vw - panelWidth - 8));
    const top = openUp ? Math.max(8, rect.top - 6) : Math.min(vh - 8, rect.bottom + 6);

    setDropUp(openUp);
    setMenuPos({ top, left, width: panelWidth, maxHeight });
  }, []);

  useEffect(() => {
    if (!isOpen || !containerRef.current) {
      setMenuPos(null);
      return;
    }
    const dialogHost = containerRef.current.closest('dialog') as HTMLElement | null;
    setPortalTarget(dialogHost || document.body);
    updateMenuPosition();

    const focusTimer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 30);

    const onScrollOrResize = () => updateMenuPosition();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [isOpen, updateMenuPosition]);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current && !containerRef.current.contains(target) &&
        dropdownRef.current && !dropdownRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  const toggleCiclo = (id: number) => {
    if (selectedSet.has(id)) {
      const next = selectedIds.filter((x) => x !== id);
      // Nunca dejar vacío por accidente al desmarcar el último; si queda 0, volver a la semana activa si existe
      if (next.length === 0 && cicloActivo) {
        onChange([cicloActivo.id]);
      } else {
        onChange(next);
      }
    } else {
      onChange([...selectedIds, id]);
    }
  };

  const selectOnlyCiclo = (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    onChange([id]);
    setIsOpen(false);
  };

  const selectMonthIds = (ids: number[]) => {
    onChange(ids);
  };

  const selectUltimasN = (n: number) => {
    const baseIdx = cicloActivo ? ciclosOrdenados.findIndex((c) => c.id === cicloActivo.id) : 0;
    const start = baseIdx >= 0 ? baseIdx : 0;
    const slice = ciclosOrdenados.slice(start, start + n).map((c) => c.id);
    if (slice.length > 0) onChange(slice);
  };

  // Etiqueta compacta del botón disparador
  const triggerLabel = useMemo(() => {
    if (selectedCiclosCrono.length === 0) {
      if (fechaDesde && fechaHasta) {
        return `Rango manual (${fmtDM(fechaDesde)} – ${fmtDM(fechaHasta)})`;
      }
      return 'Seleccionar semanas...';
    }
    if (selectedCiclosCrono.length === 1) {
      const c = selectedCiclosCrono[0];
      return `${getShortCicloLabel(c)} (${fmtDM(c.fechaInicio)} – ${fmtDM(c.fechaFin)})`;
    }
    const first = getShortCicloLabel(selectedCiclosCrono[0]).replace(/^Semana\s+/i, 'Sem. ');
    const last = getShortCicloLabel(selectedCiclosCrono[selectedCiclosCrono.length - 1]).replace(/^Semana\s+/i, 'Sem. ');
    return `${selectedCiclosCrono.length} Semanas (${first} – ${last})`;
  }, [selectedCiclosCrono, fechaDesde, fechaHasta]);

  const rangoResumen = useMemo(() => {
    if (selectedCiclosCrono.length === 0) {
      return fechaDesde && fechaHasta ? `${fmtDMY(fechaDesde)} al ${fmtDMY(fechaHasta)}` : 'Sin selección';
    }
    const ini = selectedCiclosCrono[0].fechaInicio;
    const fin = selectedCiclosCrono[selectedCiclosCrono.length - 1].fechaFin;
    return `${fmtDMY(ini)} al ${fmtDMY(fin)}`;
  }, [selectedCiclosCrono, fechaDesde, fechaHasta]);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        className={`w-full h-9 px-2.5 rounded-lg border text-xs font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer bg-white dark:bg-slate-900 ${
          isOpen
            ? 'border-blue-500 ring-2 ring-blue-500/20 text-slate-900 dark:text-slate-100'
            : selectedCiclosCrono.length > 1
              ? 'border-blue-300 bg-blue-50/40 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200 hover:border-blue-400'
              : 'border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-slate-400'
        }`}
        title="Seleccionar una o varias semanas operativas (o un mes completo)"
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          {selectedCiclosCrono.length > 1 ? (
            <Layers className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          ) : (
            <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          <span className="truncate">{triggerLabel}</span>
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {selectedCiclosCrono.length > 1 && (
            <span className="px-1.5 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-black leading-none">
              {selectedCiclosCrono.length}
            </span>
          )}
          {selectedCiclosCrono.length > 1 && cicloActivo && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onChange([cicloActivo.id]);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange([cicloActivo.id]);
                }
              }}
              className="p-0.5 rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              title="Volver a la semana activa"
            >
              <X className="w-3 h-3" />
            </span>
          )}
          <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {isOpen && menuPos && portalTarget &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{
              position: 'fixed',
              top: dropUp ? undefined : `${menuPos.top}px`,
              bottom: dropUp ? `${window.innerHeight - menuPos.top}px` : undefined,
              left: `${menuPos.left}px`,
              width: `${menuPos.width}px`,
              maxHeight: `${menuPos.maxHeight}px`,
              zIndex: 9999,
            }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Buscador superior */}
            <div className="p-2.5 border-b border-slate-100 dark:border-slate-800 space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar semana, mes (ej. diciembre) o fecha..."
                  className="w-full h-8 pl-8 pr-7 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500 focus:bg-white dark:focus:bg-slate-900"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer bg-transparent border-0 p-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Atajos rápidos */}
              <div className="flex flex-wrap items-center gap-1">
                {cicloActivo && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange([cicloActivo.id]);
                      setIsOpen(false);
                    }}
                    className={`px-2 py-1 rounded-md text-[11px] font-bold border transition-colors cursor-pointer ${
                      selectedIds.length === 1 && selectedIds[0] === cicloActivo.id
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-blue-50 hover:border-blue-300'
                    }`}
                  >
                    Semana Activa
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => selectUltimasN(2)}
                  className="px-2 py-1 rounded-md text-[11px] font-bold border bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-blue-50 hover:border-blue-300 transition-colors cursor-pointer"
                >
                  Últ. 2 Sem.
                </button>
                <button
                  type="button"
                  onClick={() => selectUltimasN(4)}
                  className="px-2 py-1 rounded-md text-[11px] font-bold border bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-blue-50 hover:border-blue-300 transition-colors cursor-pointer"
                >
                  Últ. 4 Sem.
                </button>
                <button
                  type="button"
                  onClick={() => selectUltimasN(8)}
                  className="px-2 py-1 rounded-md text-[11px] font-bold border bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-blue-50 hover:border-blue-300 transition-colors cursor-pointer"
                >
                  Últ. 8 Sem.
                </button>
              </div>

              {/* Selección rápida por Mes (dinámico desde ciclos en BD) */}
              {mesesDisponibles.length > 0 && !search.trim() && (
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-1">
                    Por Mes Completo (1 clic)
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {mesesDisponibles.map((m) => {
                      const isMonthExact =
                        selectedIds.length === m.ids.length &&
                        m.ids.every((id) => selectedSet.has(id));
                      return (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => selectMonthIds(m.ids)}
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border transition-colors cursor-pointer ${
                            isMonthExact
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                              : 'bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                          }`}
                        >
                          {m.label} ({m.ids.length})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Lista de semanas con checkboxes */}
            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5 custom-thin-scroll">
              {filteredCiclos.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 font-medium">
                  No se encontraron semanas para "{search}"
                </div>
              ) : (
                filteredCiclos.map((c) => {
                  const checked = selectedSet.has(c.id);
                  const esAbierta = String(c.estado || '').toUpperCase() === 'ABIERTO';
                  return (
                    <div
                      key={c.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => toggleCiclo(c.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleCiclo(c.id);
                        }
                      }}
                      className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'bg-blue-50/90 dark:bg-blue-950/40 text-blue-950 dark:text-blue-100'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                            checked
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-extrabold truncate">{getShortCicloLabel(c)}</span>
                            {esAbierta && (
                              <span className="px-1.5 py-0.2 rounded text-[9.5px] font-black bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                ACTIVA
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                            {fmtDMY(c.fechaInicio)} – {fmtDMY(c.fechaFin)}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => selectOnlyCiclo(c.id, e)}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 px-2 py-0.5 rounded text-[10px] font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:text-blue-700 transition-opacity cursor-pointer shrink-0"
                        title="Ver solo esta semana"
                      >
                        Solo
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Pie del selector */}
            <div className="px-3 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex items-center justify-between gap-2">
              <div className="text-[10.5px] text-slate-600 dark:text-slate-400 min-w-0 truncate">
                <span className="font-extrabold text-slate-800 dark:text-slate-200">
                  {selectedCiclosCrono.length} sem.
                </span>{' '}
                · {rangoResumen}
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-extrabold border-0 cursor-pointer shrink-0"
              >
                Aplicar
              </button>
            </div>
          </div>,
          portalTarget
        )}
    </div>
  );
};
