import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Swal from 'sweetalert2';
import { catalogosApi } from '@/api/catalogos.api';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import { useAuthStore } from '@/stores/authStore';
import {
  ReciboLiquidacionVisual,
  DEFAULT_RECIBO_CONFIG,
  DEFAULT_ORDEN_SECCIONES,
  parseReciboConfig,
  type ReciboLiquidacionDatos,
} from '@/components/common/ReciboLiquidacionVisual';
import type { EmpresaConfigDto, ReciboLiquidacionConfig, ReciboSeccionId } from '@/types';

const COLORES_PRESET = [
  { label: 'Azul Marino', hex: '#0f172a' },
  { label: 'Azul Corporativo', hex: '#0369a1' },
  { label: 'Verde Esmeralda', hex: '#065f46' },
  { label: 'Índigo', hex: '#3730a3' },
  { label: 'Grafito', hex: '#334155' },
];

const SECCION_META: Record<ReciboSeccionId, { label: string; desc: string; icon: string }> = {
  productor: {
    label: 'Productor, Finca y Banco',
    desc: 'Nombre del propietario, finca, cédula/RIF y cuenta',
    icon: 'fa-user-tie',
  },
  desglose: {
    label: 'Detalle Diario de Recolección',
    desc: 'Tabla de entregas diarias (Vaca y Búfala) con litros y precios',
    icon: 'fa-calendar-days',
  },
  resumen: {
    label: 'Resumen Financiero y Neto',
    desc: 'Subtotales por tipo, adelantos, Neto USD y Bolívares BCV',
    icon: 'fa-calculator',
  },
  firmas: {
    label: 'Referencia de Pago y Firmas',
    desc: 'Referencia bancaria y líneas de firma al pie',
    icon: 'fa-signature',
  },
};

export const EmpresaPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { canEdit } = useModulePermissions('EMPRESA');
  const hasBufala = useAuthStore((s) => s.hasTenantModule('MOD_BUFALA'));
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [previewConBufala, setPreviewConBufala] = useState<boolean>(hasBufala);
  const [tabPrincipal, setTabPrincipal] = useState<'empresa' | 'recibo'>('empresa');
  const [tabDisenador, setTabDisenador] = useState<'diseno' | 'tipografia' | 'posicion' | 'contenido'>('diseno');

  const [form, setForm] = useState<EmpresaConfigDto>({
    nombreEmpresa: '',
    nombreCorto: '',
    rif: '',
    direccion: '',
    telefono: '',
    email: '',
    logoUrl: '',
    monedaPrincipal: 'USD',
  });

  const [reciboConfig, setReciboConfig] = useState<ReciboLiquidacionConfig>({
    ...DEFAULT_RECIBO_CONFIG,
    ordenSecciones: [...DEFAULT_ORDEN_SECCIONES],
  });

  const { data: config, isLoading, refetch } = useQuery<EmpresaConfigDto>({
    queryKey: ['empresa-config'],
    queryFn: () => catalogosApi.getEmpresaConfig(),
  });

  useEffect(() => {
    if (config) {
      const nom = (config as any).nombre || config.nombreEmpresa || '';
      const logo = (config as any).logoUrl || (config as any).LogoUrl || config.logoUrl || '';
      const reciboJson =
        (config as any).reciboConfigJson || (config as any).ReciboConfigJson || config.reciboConfigJson || '';
      setForm({
        id: config.id,
        nombreEmpresa: nom,
        nombreCorto: (config as any).nombreCorto || (config as any).NombreCorto || '',
        rif: config.rif || (config as any).Rif || '',
        direccion: config.direccion || (config as any).Direccion || '',
        telefono: config.telefono || (config as any).Telefono || '',
        email: config.email || (config as any).Email || '',
        logoUrl: logo,
        monedaPrincipal: config.monedaPrincipal || 'USD',
      });
      setReciboConfig(parseReciboConfig(reciboJson));
    }
  }, [config]);

  const guardarMutation = useMutation({
    mutationFn: (dto: EmpresaConfigDto) => catalogosApi.guardarEmpresaConfig(dto),
    onSuccess: (data: any) => {
      Swal.fire({
        icon: 'success',
        title: '¡Configuración Guardada!',
        text: data.mensaje || data.message || 'Datos de empresa y diseño del recibo guardados.',
        confirmButtonColor: '#059669',
        timer: 2000,
        showConfirmButton: false,
      });
      queryClient.invalidateQueries({ queryKey: ['empresa-config'] });
    },
    onError: (err: any) => {
      Swal.fire({
        icon: 'error',
        title: 'Error al Guardar',
        text: err.response?.data?.mensaje || err.response?.data?.message || 'No se pudo guardar la configuración.',
        confirmButtonColor: '#ef4444',
      });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const nombreLimpio = (form.nombreEmpresa || form.nombre || '').trim();
    if (!nombreLimpio || !form.rif?.trim()) {
      Swal.fire({
        icon: 'warning',
        title: 'Campos Requeridos',
        text: 'Nombre de empresa y RIF son obligatorios para el membrete y los recibos.',
        confirmButtonColor: '#0284c7',
      });
      return;
    }
    const payload: EmpresaConfigDto = {
      ...form,
      nombre: nombreLimpio,
      nombreEmpresa: nombreLimpio,
      nombreCorto: (form.nombreCorto || '').trim(),
      reciboConfigJson: JSON.stringify(reciboConfig),
    };
    guardarMutation.mutate(payload);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      Swal.fire({
        icon: 'error',
        title: 'Archivo Inválido',
        text: 'Por favor seleccione una imagen en formato PNG, JPG o SVG.',
        confirmButtonColor: '#ef4444',
      });
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      Swal.fire({
        icon: 'warning',
        title: 'Imagen Muy Pesada',
        text: 'El tamaño máximo permitido para el logotipo es de 2 MB.',
        confirmButtonColor: '#d97706',
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target?.result as string;
      setForm((prev) => ({ ...prev, logoUrl: base64 }));
    };
    reader.readAsDataURL(file);
  };

  const moverSeccion = (idx: number, dir: -1 | 1) => {
    if (!canEdit) return;
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= reciboConfig.ordenSecciones.length) return;
    const nueva = [...reciboConfig.ordenSecciones];
    const [item] = nueva.splice(idx, 1);
    nueva.splice(nextIdx, 0, item);
    setReciboConfig((prev) => ({ ...prev, ordenSecciones: nueva }));
  };

  const toggleOption = (key: keyof ReciboLiquidacionConfig) => {
    if (!canEdit) return;
    setReciboConfig((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Datos de ejemplo para la vista previa en vivo
  const datosEjemplo: ReciboLiquidacionDatos = useMemo(() => {
    const precioVaca = 0.42;
    const precioBufala = 0.95;
    const tasa = 64.5;
    const dias = [
      { fecha: '2026-05-04', vaca: 420, bufala: previewConBufala ? 85 : 0 },
      { fecha: '2026-05-05', vaca: 435, bufala: previewConBufala ? 90 : 0 },
      { fecha: '2026-05-06', vaca: 410, bufala: previewConBufala ? 80 : 0 },
      { fecha: '2026-05-07', vaca: 440, bufala: previewConBufala ? 95 : 0 },
      { fecha: '2026-05-08', vaca: 425, bufala: previewConBufala ? 85 : 0 },
      { fecha: '2026-05-09', vaca: 450, bufala: previewConBufala ? 90 : 0 },
      { fecha: '2026-05-10', vaca: 420, bufala: previewConBufala ? 75 : 0 },
    ];
    const totalVaca = dias.reduce((s, d) => s + d.vaca, 0);
    const totalBufala = dias.reduce((s, d) => s + d.bufala, 0);
    const brutoUSD = Number((totalVaca * precioVaca + totalBufala * precioBufala).toFixed(2));
    const adelantosUSD = 150;
    const netoUSD = Math.max(0, Number((brutoUSD - adelantosUSD).toFixed(2)));
    return {
      numeroRecibo: '00042',
      semanaTexto: 'Semana #19 (04/05 al 10/05)',
      fechaEmision: new Date().toLocaleDateString('es-VE'),
      fincaNombre: 'Hacienda San Rafael',
      propietarioNombre: 'Carlos Mendoza',
      cedulaRif: 'V-14.520.890',
      bancoNombre: 'Banco de Venezuela',
      numeroCuenta: '0102-0541-22-0000184920',
      pagoMovil: '0414-5551234',
      totalLitros: totalVaca + totalBufala,
      totalLitrosVaca: totalVaca,
      totalLitrosBufala: totalBufala,
      precioLitroVacaUSD: precioVaca,
      precioLitroBufalaUSD: precioBufala,
      totalBrutoUSD: brutoUSD,
      totalAdelantosUSD: adelantosUSD,
      totalNetoUSD: netoUSD,
      tasaBCV: tasa,
      totalNetoBs: Number((netoUSD * tasa).toFixed(2)),
      detalleDiario: dias.map((d) => ({
        fecha: d.fecha,
        litrosVaca: d.vaca,
        litrosBufala: d.bufala,
        litrosAcida: 0,
        precioVacaUSD: precioVaca,
        precioBufalaUSD: precioBufala,
        precioAcidaUSD: 0,
        subtotalVacaUSD: Number((d.vaca * precioVaca).toFixed(2)),
        subtotalBufalaUSD: Number((d.bufala * precioBufala).toFixed(2)),
        subtotalAcidaUSD: 0,
        totalDiaUSD: Number((d.vaca * precioVaca + d.bufala * precioBufala).toFixed(2)),
      })),
    };
  }, [previewConBufala]);

  const esHorizontal = reciboConfig.orientacion === 'horizontal';

  return (
    <div className="space-y-5">
      {/* HEADER EJECUTIVO + NAVEGACIÓN SEPARADA EMPRESA / RECIBO */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-sky-600 to-blue-700 text-white flex items-center justify-center text-lg shadow-xs shrink-0">
              <i className={`fa-solid ${tabPrincipal === 'empresa' ? 'fa-building' : 'fa-file-invoice-dollar'}`}></i>
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 m-0 leading-tight">
                {tabPrincipal === 'empresa' ? 'Información de la Empresa' : 'Diseñador de Recibo Semanal'}
              </h1>
              <p className="text-xs text-slate-500 mt-0.5 mb-0">
                {tabPrincipal === 'empresa'
                  ? 'Datos fiscales, logotipo oficial, contacto e identidad operativa de la empresa.'
                  : 'Personaliza orientación, tamaño y color de textos, bloques y contenido del comprobante de liquidación.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => refetch()}
              className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              title="Recargar datos"
            >
              <i className={`fa-solid fa-arrows-rotate ${isLoading ? 'fa-spin' : ''}`}></i> Recargar
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={guardarMutation.isPending}
                className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <i className="fa-solid fa-floppy-disk"></i>
                {guardarMutation.isPending ? 'Guardando...' : 'Guardar Cambios'}
              </button>
            )}
          </div>
        </div>

        {/* SELECTOR PRINCIPAL SEPARADO: INFORMACIÓN DE EMPRESA vs DISEÑADOR DE RECIBO */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setTabPrincipal('empresa')}
            className={`flex items-center gap-3 p-3 rounded-xl border text-left transition-all cursor-pointer ${
              tabPrincipal === 'empresa'
                ? 'bg-sky-50/90 border-sky-500 ring-2 ring-sky-500/15 shadow-2xs'
                : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100/70'
            }`}
          >
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center text-sm shrink-0 ${
                tabPrincipal === 'empresa' ? 'bg-sky-600 text-white' : 'bg-white border border-slate-200 text-slate-500'
              }`}
            >
              <i className="fa-solid fa-building"></i>
            </div>
            <div className="min-w-0">
              <div className={`text-xs sm:text-sm font-extrabold ${tabPrincipal === 'empresa' ? 'text-sky-900' : 'text-slate-700'}`}>
                Información de la Empresa
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                Logotipo, razón social, nombre corto, RIF, teléfono, correo y dirección
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTabPrincipal('recibo')}
            className={`flex items-center gap-3 p-3 rounded-xl border text-left transition-all cursor-pointer ${
              tabPrincipal === 'recibo'
                ? 'bg-emerald-50/90 border-emerald-500 ring-2 ring-emerald-500/15 shadow-2xs'
                : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100/70'
            }`}
          >
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center text-sm shrink-0 ${
                tabPrincipal === 'recibo' ? 'bg-emerald-600 text-white' : 'bg-white border border-slate-200 text-slate-500'
              }`}
            >
              <i className="fa-solid fa-file-invoice-dollar"></i>
            </div>
            <div className="min-w-0">
              <div className={`text-xs sm:text-sm font-extrabold ${tabPrincipal === 'recibo' ? 'text-emerald-900' : 'text-slate-700'}`}>
                Recibo Semanal (Diseñador)
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                Orientación, colores, tamaño de textos, orden de bloques y vista previa
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* PESTAÑA 1: INFORMACIÓN DE LA EMPRESA (LIMPIA Y DEDICADA)              */}
      {/* ===================================================================== */}
      {tabPrincipal === 'empresa' && (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-8 space-y-5">
            {/* CARD A: IDENTIDAD CORPORATIVA Y LOGOTIPO */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
              <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
                <div className="w-8 h-8 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center text-sm">
                  <i className="fa-solid fa-id-card"></i>
                </div>
                <div>
                  <h3 className="m-0 text-sm font-extrabold text-slate-900">Identidad Corporativa y Logotipo</h3>
                  <span className="text-[11px] text-slate-500">Se refleja en el encabezado del sistema, reportes y membretes</span>
                </div>
              </div>

              {/* LOGOTIPO */}
              <div className="bg-slate-50 border border-dashed border-slate-300 rounded-xl p-4">
                <div className="flex flex-wrap items-center gap-4">
                  {form.logoUrl ? (
                    <div className="w-20 h-20 rounded-2xl overflow-hidden border border-slate-300 bg-white flex items-center justify-center shrink-0 shadow-2xs p-1.5">
                      <img src={form.logoUrl} alt="Logo Empresa" className="max-w-full max-h-full object-contain" />
                    </div>
                  ) : (
                    <div className="w-20 h-20 rounded-2xl bg-slate-200 text-slate-500 flex items-center justify-center text-2xl shrink-0">
                      <i className="fa-solid fa-building"></i>
                    </div>
                  )}

                  <div className="flex flex-col gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                    <div className="text-xs font-extrabold text-slate-800">Logotipo Oficial</div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => fileInputRef.current?.click()}
                        className="h-8 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <i className="fa-solid fa-upload"></i> {form.logoUrl ? 'Cambiar Logo' : 'Subir Logo'}
                      </button>
                      {form.logoUrl && canEdit && (
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, logoUrl: '' })}
                          className="h-8 px-3 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                          title="Quitar logotipo"
                        >
                          <i className="fa-solid fa-trash-can"></i> Quitar
                        </button>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500">Formatos permitidos: PNG, JPG o SVG · Máximo 2 MB</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Nombre Comercial / Razón Social <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={form.nombreEmpresa}
                    onChange={(e) => setForm({ ...form, nombreEmpresa: e.target.value })}
                    placeholder="Ej: Mi Empresa Láctea C.A."
                    disabled={!canEdit}
                    className="form-input w-full h-10 text-sm font-bold text-slate-900 rounded-xl"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Nombre Corto (Etiquetas Operativas)
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={form.nombreCorto || ''}
                    onChange={(e) => setForm({ ...form, nombreCorto: e.target.value })}
                    placeholder="Ej: Campo Verde (vacío = usa Nombre Comercial)"
                    disabled={!canEdit}
                    className="form-input w-full h-10 text-sm font-bold text-sky-900 rounded-xl"
                  />
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    Se muestra en Dashboard y Administración como &ldquo;Entradas {form.nombreCorto?.trim() || form.nombreEmpresa || 'Empresa'}&rdquo;.
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    RIF / Identificación Fiscal <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={form.rif}
                    onChange={(e) => setForm({ ...form, rif: e.target.value.toUpperCase() })}
                    placeholder="Ej: J-50000000-0"
                    disabled={!canEdit}
                    className="form-input w-full h-10 text-sm font-mono font-bold text-slate-900 rounded-xl"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Teléfono de Contacto
                  </label>
                  <input
                    type="text"
                    value={form.telefono}
                    onChange={(e) => setForm({ ...form, telefono: e.target.value })}
                    placeholder="Ej: +58 414-0000000"
                    disabled={!canEdit}
                    className="form-input w-full h-10 text-sm rounded-xl"
                  />
                </div>
              </div>
            </div>

            {/* CARD B: CONTACTO Y UBICACIÓN */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
              <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
                <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center text-sm">
                  <i className="fa-solid fa-location-dot"></i>
                </div>
                <div>
                  <h3 className="m-0 text-sm font-extrabold text-slate-900">Correo y Dirección</h3>
                  <span className="text-[11px] text-slate-500">Información institucional visible en documentos y comprobantes</span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Correo Institucional
                  </label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="Ej: administracion@empresa.com"
                    disabled={!canEdit}
                    className="form-input w-full h-10 text-sm rounded-xl"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Dirección Fiscal / Operativa
                  </label>
                  <input
                    type="text"
                    value={form.direccion}
                    onChange={(e) => setForm({ ...form, direccion: e.target.value })}
                    placeholder="Ej: Carretera Nacional, Sector El Cruce"
                    disabled={!canEdit}
                    className="form-input w-full h-10 text-sm rounded-xl"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* COLUMNA DERECHA: RESUMEN DE IDENTIDAD Y ACCESO RÁPIDO AL DISEÑADOR DE RECIBO */}
          <div className="lg:col-span-4 space-y-4 lg:sticky lg:top-4">
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div
                className="p-4 flex items-center gap-3 recibo-visual-root"
                style={{ background: reciboConfig.colorAcento || '#0f172a' }}
              >
                <div className="w-12 h-12 rounded-xl bg-white flex items-center justify-center overflow-hidden shrink-0 p-1">
                  {form.logoUrl ? (
                    <img src={form.logoUrl} alt="Logo" className="max-w-full max-h-full object-contain" />
                  ) : (
                    <span className="text-sm font-black" style={{ color: reciboConfig.colorAcento || '#0f172a' }}>
                      {(form.nombreEmpresa || 'TL').slice(0, 2).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-black uppercase truncate" style={{ color: reciboConfig.colorTextoEncabezado || '#ffffff' }}>
                    {form.nombreEmpresa || 'NOMBRE DE LA EMPRESA'}
                  </div>
                  <div className="text-[11px] font-semibold truncate" style={{ color: reciboConfig.colorSubtextoEncabezado || '#e2e8f0' }}>
                    {form.rif ? `RIF: ${form.rif}` : 'RIF sin registrar'}
                  </div>
                </div>
              </div>

              <div className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start gap-2.5 text-slate-700">
                  <i className="fa-solid fa-tag text-sky-600 mt-0.5 w-4 text-center"></i>
                  <div>
                    <div className="text-[10.5px] font-bold text-slate-400 uppercase">Etiqueta Operativa</div>
                    <div className="font-bold text-slate-800">{form.nombreCorto?.trim() || form.nombreEmpresa || 'Sin definir'}</div>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 text-slate-700">
                  <i className="fa-solid fa-phone text-emerald-600 mt-0.5 w-4 text-center"></i>
                  <div>
                    <div className="text-[10.5px] font-bold text-slate-400 uppercase">Teléfono</div>
                    <div className="font-semibold text-slate-800">{form.telefono || 'No registrado'}</div>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 text-slate-700">
                  <i className="fa-solid fa-envelope text-indigo-600 mt-0.5 w-4 text-center"></i>
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-bold text-slate-400 uppercase">Correo</div>
                    <div className="font-semibold text-slate-800 break-all">{form.email || 'No registrado'}</div>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 text-slate-700">
                  <i className="fa-solid fa-location-dot text-rose-500 mt-0.5 w-4 text-center"></i>
                  <div>
                    <div className="text-[10.5px] font-bold text-slate-400 uppercase">Dirección</div>
                    <div className="font-semibold text-slate-800">{form.direccion || 'No registrada'}</div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setTabPrincipal('recibo')}
                    className="w-full h-9 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <i className="fa-solid fa-file-invoice-dollar"></i>
                    Ir al Diseñador de Recibo Semanal
                    <i className="fa-solid fa-arrow-right text-[10px]"></i>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* ===================================================================== */}
      {/* PESTAÑA 2: DISEÑADOR DE RECIBO SEMANAL + VISTA PREVIA EN VIVO         */}
      {/* ===================================================================== */}
      {tabPrincipal === 'recibo' && (
        <div className={`grid grid-cols-1 ${esHorizontal ? 'gap-5' : 'xl:grid-cols-12 gap-5 items-start'}`}>
          <form onSubmit={handleSubmit} className={esHorizontal ? '' : 'xl:col-span-6'}>
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center text-sm">
                    <i className="fa-solid fa-sliders"></i>
                  </div>
                  <div>
                    <h3 className="m-0 text-sm font-extrabold text-slate-900">
                      Personalización del Recibo Semanal
                    </h3>
                    <span className="text-[11px] text-slate-500">
                      Todos los cambios se previsualizan al instante y se aplican en Liquidaciones
                    </span>
                  </div>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() =>
                      setReciboConfig({
                        ...DEFAULT_RECIBO_CONFIG,
                        ordenSecciones: [...DEFAULT_ORDEN_SECCIONES],
                      })
                    }
                    className="text-[11px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer bg-transparent border-0"
                  >
                    Restaurar todo
                  </button>
                )}
              </div>

              {/* PESTAÑAS DEL DISEÑADOR */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
                {[
                  { id: 'diseno' as const, label: '1. Diseño', icon: 'fa-table-columns' },
                  { id: 'tipografia' as const, label: '2. Textos y Color', icon: 'fa-text-height' },
                  { id: 'posicion' as const, label: '3. Posición', icon: 'fa-arrows-up-down-left-right' },
                  { id: 'contenido' as const, label: '4. Contenido', icon: 'fa-list-check' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTabDisenador(t.id)}
                    className={`h-8 px-2.5 rounded-lg text-[11.5px] font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer border-0 transition-all ${
                      tabDisenador === t.id
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'bg-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <i className={`fa-solid ${t.icon}`}></i>
                    {t.label}
                  </button>
                ))}
              </div>

            {/* TAB 1: DISEÑO Y ORIENTACIÓN */}
            {tabDisenador === 'diseno' && (
              <div className="space-y-4">
                {/* ORIENTACIÓN VERTICAL VS HORIZONTAL */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Orientación del Recibo
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    {[
                      {
                        val: 'vertical' as const,
                        title: 'Vertical (Comprobante)',
                        desc: 'Ideal para leer en celular y WhatsApp',
                        icon: 'fa-file-invoice',
                      },
                      {
                        val: 'horizontal' as const,
                        title: 'Horizontal (Planilla)',
                        desc: 'Hoja ancha apaisada con tabla semanal Lun–Dom a todo lo ancho',
                        icon: 'fa-table-columns',
                      },
                    ].map((opt) => {
                      const active = reciboConfig.orientacion === opt.val;
                      return (
                        <button
                          key={opt.val}
                          type="button"
                          disabled={!canEdit}
                          onClick={() =>
                            setReciboConfig((prev) => ({
                              ...prev,
                              orientacion: opt.val,
                              layoutHorizontal: opt.val === 'horizontal' ? 'apilado' : prev.layoutHorizontal,
                              formatoTablaDiaria:
                                opt.val === 'horizontal' ? 'horizontal-matriz' : prev.formatoTablaDiaria,
                            }))
                          }
                          className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                            active
                              ? 'border-sky-600 bg-sky-50/70 ring-2 ring-sky-600/15'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
                            <i className={`fa-solid ${opt.icon} ${active ? 'text-sky-600' : 'text-slate-400'}`}></i>
                            {opt.title}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* DISPOSICIÓN HORIZONTAL (solo cuando orientacion === horizontal) */}
                {esHorizontal && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Distribución del Cuerpo Horizontal
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { val: 'apilado' as const, label: 'Bandas Completas (Arriba ➔ Abajo)' },
                        { val: 'dos-columnas' as const, label: 'En Columnas (Izquierda ➔ Derecha)' },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => setReciboConfig({ ...reciboConfig, layoutHorizontal: opt.val })}
                          className={`h-9 px-3 rounded-lg border text-xs font-bold cursor-pointer ${
                            reciboConfig.layoutHorizontal === opt.val
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* FORMATO DE TABLA DIARIA */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Formato de la Tabla de Entregas Diarias
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { val: 'vertical-filas' as const, label: 'Vertical (1 fila por día y tipo)' },
                      { val: 'horizontal-matriz' as const, label: 'Horizontal (Matriz Lun · Mar · Mié...)' },
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => setReciboConfig({ ...reciboConfig, formatoTablaDiaria: opt.val })}
                        className={`h-9 px-3 rounded-lg border text-xs font-bold cursor-pointer ${
                          reciboConfig.formatoTablaDiaria === opt.val
                            ? 'border-sky-600 bg-sky-600 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* ESTILO ENCABEZADO + DENSIDAD */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Estilo de Encabezado
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {[
                        { val: 'barra-solida' as const, label: 'Barra Sólida' },
                        { val: 'limpio-borde' as const, label: 'Blanco Limpio' },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => setReciboConfig({ ...reciboConfig, estiloEncabezado: opt.val })}
                          className={`h-8 px-2.5 rounded-lg border text-xs font-bold cursor-pointer ${
                            reciboConfig.estiloEncabezado === opt.val
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Densidad / Espaciado
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[
                        { val: 'compacto' as const, label: 'Compacto' },
                        { val: 'normal' as const, label: 'Normal' },
                        { val: 'amplio' as const, label: 'Amplio' },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => setReciboConfig({ ...reciboConfig, densidad: opt.val })}
                          className={`h-8 px-2 rounded-lg border text-xs font-bold cursor-pointer ${
                            reciboConfig.densidad === opt.val
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* COLOR CORPORATIVO */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Color Corporativo
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {COLORES_PRESET.map((c) => {
                      const active = reciboConfig.colorAcento.toLowerCase() === c.hex.toLowerCase();
                      return (
                        <button
                          key={c.hex}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => setReciboConfig({ ...reciboConfig, colorAcento: c.hex })}
                          className={`h-8 px-2.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                            active
                              ? 'border-slate-900 bg-slate-100 text-slate-900 ring-2 ring-slate-900/15'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-black/15"
                            style={{ backgroundColor: c.hex }}
                          />
                          {c.label}
                        </button>
                      );
                    })}
                    <label className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-600 inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="color"
                        disabled={!canEdit}
                        value={reciboConfig.colorAcento}
                        onChange={(e) => setReciboConfig({ ...reciboConfig, colorAcento: e.target.value })}
                        className="w-4 h-4 border-0 p-0 bg-transparent cursor-pointer"
                      />
                      Otro
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: TEXTOS Y COLORES DEL RECIBO */}
            {tabDisenador === 'tipografia' && (
              <div className="space-y-4">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3.5">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
                    <div className="flex items-center gap-2">
                      <i className="fa-solid fa-text-height text-sky-600 text-xs"></i>
                      <span className="text-xs font-extrabold text-slate-900">
                        Tamaño y Color de Textos del Recibo
                      </span>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() =>
                          setReciboConfig((prev) => ({
                            ...prev,
                            colorTextoEncabezado: '',
                            colorSubtextoEncabezado: '',
                            colorTituloRecibo: '',
                            colorTextoCuerpo: '#0f172a',
                            tamanoNombreEmpresa: 18,
                            tamanoSubtextoEncabezado: 11.5,
                            tamanoTituloRecibo: 12.5,
                            tamanoTextoCuerpo: 12,
                          }))
                        }
                        className="text-[11px] font-bold text-sky-700 hover:text-sky-900 bg-transparent border-0 cursor-pointer"
                      >
                        Restablecer textos
                      </button>
                    )}
                  </div>

                  {/* TAMAÑOS DE TEXTO */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[
                      {
                        key: 'tamanoNombreEmpresa' as const,
                        label: 'Nombre de Empresa',
                        min: 13,
                        max: 28,
                        step: 0.5,
                        def: 18,
                      },
                      {
                        key: 'tamanoSubtextoEncabezado' as const,
                        label: 'RIF, Contacto y Fecha',
                        min: 9,
                        max: 16,
                        step: 0.5,
                        def: 11.5,
                      },
                      {
                        key: 'tamanoTituloRecibo' as const,
                        label: 'Título del Comprobante',
                        min: 10,
                        max: 20,
                        step: 0.5,
                        def: 12.5,
                      },
                      {
                        key: 'tamanoTextoCuerpo' as const,
                        label: 'Textos y Tabla del Cuerpo',
                        min: 10,
                        max: 16,
                        step: 0.5,
                        def: 12,
                      },
                    ].map((s) => {
                      const valActual = Number(reciboConfig[s.key] ?? s.def);
                      return (
                        <div key={s.key} className="bg-white border border-slate-200 rounded-lg px-3 py-2">
                          <div className="flex items-center justify-between text-[11.5px] font-bold text-slate-700 mb-1">
                            <span>{s.label}</span>
                            <span className="font-mono text-sky-700 bg-sky-50 px-1.5 py-0.5 rounded">
                              {valActual}px
                            </span>
                          </div>
                          <input
                            type="range"
                            min={s.min}
                            max={s.max}
                            step={s.step}
                            disabled={!canEdit}
                            value={valActual}
                            onChange={(e) =>
                              setReciboConfig((prev) => ({
                                ...prev,
                                [s.key]: Number(e.target.value),
                              }))
                            }
                            className="w-full accent-sky-600 cursor-pointer"
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* COLORES DE TEXTO */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[
                      {
                        key: 'colorTextoEncabezado' as const,
                        label: 'Color Nombre y Recibo (Encabezado)',
                        fallback: reciboConfig.estiloEncabezado === 'limpio-borde' ? '#0f172a' : '#ffffff',
                        presets: ['#ffffff', '#fef3c7', '#fde68a', '#0f172a'],
                      },
                      {
                        key: 'colorSubtextoEncabezado' as const,
                        label: 'Color RIF, Teléfono y Emitido',
                        fallback: reciboConfig.estiloEncabezado === 'limpio-borde' ? '#475569' : '#e2e8f0',
                        presets: ['#e2e8f0', '#ffffff', '#d1fae5', '#475569'],
                      },
                      {
                        key: 'colorTituloRecibo' as const,
                        label: 'Color Título del Comprobante',
                        fallback: reciboConfig.colorAcento || '#0f172a',
                        presets: ['#065f46', '#0369a1', '#0f172a', '#3730a3'],
                      },
                      {
                        key: 'colorTextoCuerpo' as const,
                        label: 'Color Texto del Cuerpo y Tabla',
                        fallback: '#0f172a',
                        presets: ['#0f172a', '#1e293b', '#334155', '#065f46'],
                      },
                    ].map((col) => {
                      const valor = (reciboConfig[col.key] || '').trim() || col.fallback;
                      const esAuto = !(reciboConfig[col.key] || '').trim();
                      return (
                        <div key={col.key} className="bg-white border border-slate-200 rounded-lg px-3 py-2 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-700">{col.label}</span>
                            {!esAuto && canEdit && (
                              <button
                                type="button"
                                onClick={() => setReciboConfig((prev) => ({ ...prev, [col.key]: '' }))}
                                className="text-[10px] font-bold text-slate-500 hover:text-slate-800 bg-transparent border-0 cursor-pointer"
                              >
                                Auto
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {col.presets.map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                disabled={!canEdit}
                                onClick={() => setReciboConfig((prev) => ({ ...prev, [col.key]: hex }))}
                                title={hex}
                                className={`w-6 h-6 rounded-md border cursor-pointer ${
                                  valor.toLowerCase() === hex.toLowerCase()
                                    ? 'ring-2 ring-sky-600 border-slate-900'
                                    : 'border-slate-300'
                                }`}
                                style={{ backgroundColor: hex }}
                              />
                            ))}
                            <label className="h-6 px-2 rounded-md border border-slate-300 bg-slate-50 text-[10.5px] font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="color"
                                disabled={!canEdit}
                                value={valor}
                                onChange={(e) =>
                                  setReciboConfig((prev) => ({ ...prev, [col.key]: e.target.value }))
                                }
                                className="w-3.5 h-3.5 border-0 p-0 bg-transparent cursor-pointer"
                              />
                              <span>{valor}</span>
                            </label>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: POSICIÓN Y ORDEN */}
            {tabDisenador === 'posicion' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Posición del Logo y Membrete
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[
                        { val: 'izquierda' as const, label: 'Izquierda', icon: 'fa-align-left' },
                        { val: 'centro' as const, label: 'Centro', icon: 'fa-align-center' },
                        { val: 'derecha' as const, label: 'Derecha', icon: 'fa-align-right' },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => setReciboConfig({ ...reciboConfig, posicionLogo: opt.val })}
                          className={`h-9 px-2 rounded-lg border text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer ${
                            reciboConfig.posicionLogo === opt.val
                              ? 'border-sky-600 bg-sky-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <i className={`fa-solid ${opt.icon}`}></i> {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Alineación del Título
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[
                        { val: 'izquierda' as const, label: 'Izquierda', icon: 'fa-align-left' },
                        { val: 'centro' as const, label: 'Centro', icon: 'fa-align-center' },
                        { val: 'derecha' as const, label: 'Derecha', icon: 'fa-align-right' },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => setReciboConfig({ ...reciboConfig, alineacionTitulo: opt.val })}
                          className={`h-9 px-2 rounded-lg border text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer ${
                            reciboConfig.alineacionTitulo === opt.val
                              ? 'border-sky-600 bg-sky-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <i className={`fa-solid ${opt.icon}`}></i> {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* REORDENAR BLOQUES DEL RECIBO */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {esHorizontal && reciboConfig.layoutHorizontal === 'dos-columnas'
                      ? 'Orden de los Bloques en Horizontal (Izquierda ➔ Derecha)'
                      : 'Orden de los Bloques en Vertical (Arriba ➔ Abajo)'}
                  </label>
                  <div className="space-y-2">
                    {reciboConfig.ordenSecciones.map((secId, idx) => {
                      const meta = SECCION_META[secId];
                      return (
                        <div
                          key={secId}
                          className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-6 h-6 rounded-md bg-slate-900 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                                <i className={`fa-solid ${meta.icon} text-sky-600`}></i>
                                {meta.label}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">{meta.desc}</div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={!canEdit || idx === 0}
                              onClick={() => moverSeccion(idx, -1)}
                              className="w-7 h-7 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs flex items-center justify-center cursor-pointer disabled:opacity-35"
                              title={esHorizontal && reciboConfig.layoutHorizontal === 'dos-columnas' ? 'Mover a la izquierda' : 'Subir bloque'}
                            >
                              <i className={`fa-solid ${esHorizontal && reciboConfig.layoutHorizontal === 'dos-columnas' ? 'fa-arrow-left' : 'fa-arrow-up'}`}></i>
                            </button>
                            <button
                              type="button"
                              disabled={!canEdit || idx === reciboConfig.ordenSecciones.length - 1}
                              onClick={() => moverSeccion(idx, 1)}
                              className="w-7 h-7 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs flex items-center justify-center cursor-pointer disabled:opacity-35"
                              title={esHorizontal && reciboConfig.layoutHorizontal === 'dos-columnas' ? 'Mover a la derecha' : 'Bajar bloque'}
                            >
                              <i className={`fa-solid ${esHorizontal && reciboConfig.layoutHorizontal === 'dos-columnas' ? 'fa-arrow-right' : 'fa-arrow-down'}`}></i>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: CONTENIDO Y TEXTOS */}
            {tabDisenador === 'contenido' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Título del Recibo
                    </label>
                    <input
                      type="text"
                      value={reciboConfig.titulo}
                      onChange={(e) => setReciboConfig({ ...reciboConfig, titulo: e.target.value })}
                      placeholder="Ej: COMPROBANTE DE LIQUIDACIÓN SEMANAL"
                      disabled={!canEdit}
                      className="form-input w-full h-9 text-xs font-bold rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Subtítulo / Actividad
                    </label>
                    <input
                      type="text"
                      value={reciboConfig.subtitulo}
                      onChange={(e) => setReciboConfig({ ...reciboConfig, subtitulo: e.target.value })}
                      placeholder="Ej: Recolección y Transporte de Leche"
                      disabled={!canEdit}
                      className="form-input w-full h-9 text-xs rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Elementos Visibles en el Recibo
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {[
                      { key: 'mostrarLogo' as const, label: 'Logotipo en Encabezado' },
                      { key: 'mostrarContacto' as const, label: 'Teléfono y Correo de Empresa' },
                      { key: 'mostrarDireccion' as const, label: 'Dirección de la Empresa' },
                      { key: 'mostrarDesgloseDiario' as const, label: 'Tabla Diaria de Entregas' },
                      { key: 'mostrarPrecioUnitario' as const, label: 'Columna de Precio por Litro' },
                      { key: 'mostrarDatosBancarios' as const, label: 'Datos Bancarios del Propietario' },
                      { key: 'mostrarAdelantos' as const, label: 'Deducción de Adelantos' },
                      { key: 'mostrarEquivalenteBs' as const, label: 'Equivalente en Bs (Tasa BCV)' },
                      { key: 'mostrarFirmas' as const, label: 'Espacio para Firmas al Pie' },
                    ].map((opt) => (
                      <label
                        key={opt.key}
                        className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer select-none transition-colors ${
                          reciboConfig[opt.key]
                            ? 'bg-sky-50/70 border-sky-200 text-slate-800'
                            : 'bg-slate-50 border-slate-200 text-slate-500'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(reciboConfig[opt.key])}
                          disabled={!canEdit}
                          onChange={() => toggleOption(opt.key)}
                          className="w-4 h-4 rounded accent-sky-600 cursor-pointer"
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nota al Pie del Recibo
                  </label>
                  <textarea
                    rows={2}
                    value={reciboConfig.notaPie}
                    onChange={(e) => setReciboConfig({ ...reciboConfig, notaPie: e.target.value })}
                    placeholder="Ej: Gracias por su valiosa producción. Cualquier observación dentro de las 48h."
                    disabled={!canEdit}
                    className="form-input w-full px-3 py-2 text-xs rounded-lg resize-y"
                  />
                </div>
              </div>
            )}
          </div>
        </form>

        {/* PREVISUALIZACIÓN EN VIVO DEL RECIBO SEMANAL */}
        <div className={esHorizontal ? 'space-y-2.5' : 'xl:col-span-6 xl:sticky xl:top-4 space-y-2.5'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
              <i className="fa-solid fa-eye text-sky-600"></i>
              Previsualización en Vivo ({esHorizontal ? 'Horizontal' : 'Vertical'})
            </div>

            <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setPreviewConBufala(false)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer border-0 transition-all ${
                  !previewConBufala ? 'bg-white text-slate-900 shadow-xs' : 'bg-transparent text-slate-500'
                }`}
              >
                Solo Vaca
              </button>
              <button
                type="button"
                onClick={() => setPreviewConBufala(true)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer border-0 transition-all ${
                  previewConBufala ? 'bg-white text-purple-700 shadow-xs' : 'bg-transparent text-slate-500'
                }`}
              >
                Vaca + Búfala
              </button>
            </div>
          </div>

          <ReciboLiquidacionVisual
            empresa={{
              nombreEmpresa: form.nombreEmpresa || 'MI EMPRESA DE TRANSPORTE',
              rif: form.rif,
              telefono: form.telefono,
              email: form.email,
              direccion: form.direccion,
              logoUrl: form.logoUrl,
            }}
            config={reciboConfig}
            datos={datosEjemplo}
          />

          <p className="text-[11px] text-slate-500 text-center m-0">
            Vista previa real. Al abrir <strong>Recibo</strong> en <strong>Liquidaciones</strong> se llena automáticamente con los días, litros y precios reales del propietario y se puede descargar en PNG o imprimir.
          </p>
        </div>
      </div>
      )}
    </div>
  );
};

export default EmpresaPage;
