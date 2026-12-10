import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RutasLogisticaPage } from './RutasLogisticaPage';
import { PlanificacionRutasChoferesPage } from './PlanificacionRutasChoferesPage';
import { MapaRutasPage } from './MapaRutasPage';
import { useAuthStore } from '@/stores/authStore';

type TabLogistica = 'circuitos' | 'planificacion' | 'mapa';

export const LogisticaRutasPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const hasMapa = useAuthStore((s) => s.hasTenantModule('MOD_MAPA_RUTAS'));

  const resolveInitialTab = (): TabLogistica => {
    const t = searchParams.get('tab');
    if (t === 'planificacion') return 'planificacion';
    if (t === 'mapa' && hasMapa) return 'mapa';
    return 'circuitos';
  };

  const [activeTab, setActiveTab] = useState<TabLogistica>(resolveInitialTab);

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'circuitos' || t === 'planificacion' || (t === 'mapa' && hasMapa)) {
      setActiveTab(t);
    }
  }, [searchParams, hasMapa]);

  const handleTab = (tab: TabLogistica) => {
    setActiveTab(tab);
    setSearchParams({ tab }, { replace: true });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2.5">
        <button
          type="button"
          onClick={() => handleTab('circuitos')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            activeTab === 'circuitos'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <i className="fa-solid fa-route"></i>
          1. Circuitos y Rutas Base
        </button>

        <button
          type="button"
          onClick={() => handleTab('planificacion')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            activeTab === 'planificacion'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <i className="fa-solid fa-calendar-check"></i>
          2. Planificación Rutas-Choferes
        </button>

        {hasMapa && (
          <button
            type="button"
            onClick={() => handleTab('mapa')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
              activeTab === 'mapa'
                ? 'bg-teal-600 text-white shadow-sm'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            <i className="fa-solid fa-map-location-dot"></i>
            3. Mapa de Rutas &amp; GPS
          </button>
        )}
      </div>

      {activeTab === 'circuitos' && <RutasLogisticaPage />}
      {activeTab === 'planificacion' && <PlanificacionRutasChoferesPage esIntegrado={true} />}
      {activeTab === 'mapa' && hasMapa && <MapaRutasPage />}
    </div>
  );
};
