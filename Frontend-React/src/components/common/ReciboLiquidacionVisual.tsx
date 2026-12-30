import React from 'react';
import type { DetalleDiarioLiquidacionDto, ReciboLiquidacionConfig, ReciboSeccionId } from '@/types';

export const DEFAULT_ORDEN_SECCIONES: ReciboSeccionId[] = [
  'productor',
  'desglose',
  'resumen',
  'firmas',
];

export const DEFAULT_RECIBO_CONFIG: ReciboLiquidacionConfig = {
  titulo: 'COMPROBANTE DE LIQUIDACIÓN SEMANAL',
  subtitulo: 'Recolección y Transporte de Leche',
  colorAcento: '#0f172a',
  colorTextoEncabezado: '',
  colorSubtextoEncabezado: '',
  colorTituloRecibo: '',
  colorTextoCuerpo: '#0f172a',
  tamanoNombreEmpresa: 18,
  tamanoSubtextoEncabezado: 11.5,
  tamanoTituloRecibo: 12.5,
  tamanoTextoCuerpo: 12,
  orientacion: 'vertical',
  layoutHorizontal: 'apilado',
  estiloEncabezado: 'barra-solida',
  posicionLogo: 'izquierda',
  alineacionTitulo: 'izquierda',
  formatoTablaDiaria: 'vertical-filas',
  densidad: 'normal',
  ordenSecciones: [...DEFAULT_ORDEN_SECCIONES],
  mostrarLogo: true,
  mostrarContacto: true,
  mostrarDireccion: true,
  mostrarDesgloseDiario: true,
  mostrarPrecioUnitario: true,
  mostrarDatosBancarios: true,
  mostrarAdelantos: true,
  mostrarEquivalenteBs: true,
  mostrarFirmas: false,
  notaPie: 'Documento informativo de liquidación semanal. Gracias por su confianza.',
};

export function parseReciboConfig(json?: string | null): ReciboLiquidacionConfig {
  if (!json) return { ...DEFAULT_RECIBO_CONFIG, ordenSecciones: [...DEFAULT_ORDEN_SECCIONES] };
  try {
    const parsed = JSON.parse(json);
    const base: ReciboLiquidacionConfig = {
      ...DEFAULT_RECIBO_CONFIG,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
    // Garantizar que ordenSecciones siempre contenga las 4 secciones válidas sin duplicados
    const validas: ReciboSeccionId[] = ['productor', 'desglose', 'resumen', 'firmas'];
    const incoming = Array.isArray(base.ordenSecciones) ? base.ordenSecciones : [];
    const limpias = incoming.filter((s): s is ReciboSeccionId => validas.includes(s as ReciboSeccionId));
    validas.forEach((v) => {
      if (!limpias.includes(v)) limpias.push(v);
    });
    base.ordenSecciones = limpias;
    return base;
  } catch {
    return { ...DEFAULT_RECIBO_CONFIG, ordenSecciones: [...DEFAULT_ORDEN_SECCIONES] };
  }
}

export interface ReciboEmpresaInfo {
  nombreEmpresa: string;
  rif?: string;
  telefono?: string;
  email?: string;
  direccion?: string;
  logoUrl?: string;
}

export interface ReciboLiquidacionDatos {
  numeroRecibo: string;
  semanaTexto: string;
  fechaEmision?: string;
  fincaNombre: string;
  propietarioNombre: string;
  cedulaRif?: string;
  bancoNombre?: string;
  numeroCuenta?: string;
  pagoMovil?: string;
  totalLitros: number;
  totalLitrosVaca: number;
  totalLitrosBufala: number;
  totalLitrosAcidos?: number;
  precioLitroVacaUSD: number;
  precioLitroBufalaUSD?: number;
  precioLitroAcidaUSD?: number;
  totalBrutoUSD: number;
  totalAdelantosUSD: number;
  totalNetoUSD: number;
  tasaBCV: number;
  totalNetoBs: number;
  referenciaPago?: string;
  pagado?: boolean;
  detalleDiario?: DetalleDiarioLiquidacionDto[];
  cargandoDetalle?: boolean;
}

interface Props {
  empresa: ReciboEmpresaInfo;
  config: ReciboLiquidacionConfig;
  datos: ReciboLiquidacionDatos;
  containerId?: string;
}

const DIAS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function formatFechaCorta(fechaIso: string): { dia: string; ddmm: string; full: string } {
  const clean = fechaIso.includes('T') ? fechaIso.split('T')[0] : fechaIso;
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return { dia: '', ddmm: fechaIso, full: fechaIso };
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  const dia = DIAS_ES[dt.getDay()] || '';
  const dd = String(parts[2]).padStart(2, '0');
  const mm = String(parts[1]).padStart(2, '0');
  return { dia, ddmm: `${dd}/${mm}`, full: `${dia} ${dd}/${mm}` };
}

export const ReciboLiquidacionVisual: React.FC<Props> = ({
  empresa,
  config,
  datos,
  containerId,
}) => {
  const accent = config.colorAcento || '#0f172a';
  const esHorizontal = config.orientacion === 'horizontal';
  const esLimpio = config.estiloEncabezado === 'limpio-borde';

  // Colores y tamaños de texto personalizables desde "Datos de Empresa"
  const headerTitleColor =
    (config.colorTextoEncabezado || '').trim() || (esLimpio ? '#0f172a' : '#ffffff');
  const headerSubColor =
    (config.colorSubtextoEncabezado || '').trim() || (esLimpio ? '#475569' : '#e2e8f0');
  const tituloReciboColor = (config.colorTituloRecibo || '').trim() || accent;
  const bodyTextColor = (config.colorTextoCuerpo || '').trim() || '#0f172a';

  const sizeNombre = Number(config.tamanoNombreEmpresa) > 0
    ? Number(config.tamanoNombreEmpresa)
    : config.densidad === 'compacto' ? 15 : 18;
  const sizeSubHeader = Number(config.tamanoSubtextoEncabezado) > 0
    ? Number(config.tamanoSubtextoEncabezado)
    : 11.5;
  const sizeTituloRecibo = Number(config.tamanoTituloRecibo) > 0
    ? Number(config.tamanoTituloRecibo)
    : 12.5;
  const sizeBody = Number(config.tamanoTextoCuerpo) > 0
    ? Number(config.tamanoTextoCuerpo)
    : config.densidad === 'compacto' ? 10.5 : config.densidad === 'amplio' ? 13 : 12;

  // Escala según densidad
  const padHeader =
    config.densidad === 'compacto' ? '12px 16px' : config.densidad === 'amplio' ? '22px 26px' : '16px 20px';
  const padBody =
    config.densidad === 'compacto' ? '12px 16px' : config.densidad === 'amplio' ? '22px 26px' : '16px 20px';
  const gapSec = config.densidad === 'compacto' ? '10px' : config.densidad === 'amplio' ? '18px' : '14px';
  const cellPad = config.densidad === 'compacto' ? '4px 8px' : config.densidad === 'amplio' ? '8px 12px' : '6px 10px';
  const fontTable = `${sizeBody}px`;

  const hasBufala =
    (datos.totalLitrosBufala || 0) > 0 ||
    (datos.detalleDiario || []).some((d) => (d.litrosBufala || 0) > 0);
  const hasVaca =
    (datos.totalLitrosVaca || 0) > 0 ||
    (datos.detalleDiario || []).some((d) => (d.litrosVaca || 0) > 0) ||
    !hasBufala;
  const hasAcida =
    (datos.totalLitrosAcidos || 0) > 0 ||
    (datos.detalleDiario || []).some((d) => (d.litrosAcida || 0) > 0);

  // Filas diarias para formato vertical
  const filasDiarias: Array<{
    key: string;
    fechaLabel: string;
    tipo: 'VACA' | 'BUFALA' | 'ACIDA';
    litros: number;
    precio: number;
    subtotal: number;
  }> = [];

  (datos.detalleDiario || []).forEach((d, idx) => {
    const fechaLabel = formatFechaCorta(d.fecha).full;
    if (d.litrosVaca > 0) {
      filasDiarias.push({
        key: `${idx}-vaca`,
        fechaLabel,
        tipo: 'VACA',
        litros: d.litrosVaca,
        precio: d.precioVacaUSD || datos.precioLitroVacaUSD || 0,
        subtotal: d.subtotalVacaUSD || d.litrosVaca * (d.precioVacaUSD || datos.precioLitroVacaUSD || 0),
      });
    }
    if (d.litrosBufala > 0) {
      filasDiarias.push({
        key: `${idx}-bufala`,
        fechaLabel,
        tipo: 'BUFALA',
        litros: d.litrosBufala,
        precio: d.precioBufalaUSD || datos.precioLitroBufalaUSD || 0,
        subtotal: d.subtotalBufalaUSD || d.litrosBufala * (d.precioBufalaUSD || datos.precioLitroBufalaUSD || 0),
      });
    }
    if (d.litrosAcida > 0) {
      filasDiarias.push({
        key: `${idx}-acida`,
        fechaLabel,
        tipo: 'ACIDA',
        litros: d.litrosAcida,
        precio: d.precioAcidaUSD || datos.precioLitroAcidaUSD || 0,
        subtotal: d.subtotalAcidaUSD || d.litrosAcida * (d.precioAcidaUSD || datos.precioLitroAcidaUSD || 0),
      });
    }
  });

  const litrosVacaResumen =
    datos.totalLitrosVaca > 0 ? datos.totalLitrosVaca : !hasBufala ? datos.totalLitros : 0;
  const litrosBufalaResumen = datos.totalLitrosBufala || 0;
  const subtotalVacaResumen = litrosVacaResumen * (datos.precioLitroVacaUSD || 0);
  const subtotalBufalaResumen = litrosBufalaResumen * (datos.precioLitroBufalaUSD || 0);

  // Bloques reutilizables del Encabezado
  const logoBox = config.mostrarLogo ? (
    <div
      style={{
        width: config.densidad === 'compacto' ? '44px' : '54px',
        height: config.densidad === 'compacto' ? '44px' : '54px',
        borderRadius: '11px',
        background: '#ffffff',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        flexShrink: 0,
        border: esLimpio ? `1.5px solid ${accent}` : '2px solid rgba(255,255,255,0.28)',
      }}
    >
      {empresa.logoUrl ? (
        <img
          src={empresa.logoUrl}
          alt="Logo"
          style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
        />
      ) : (
        <span style={{ fontSize: '18px', fontWeight: 900, color: accent }}>
          {(empresa.nombreEmpresa || 'TL').slice(0, 2).toUpperCase()}
        </span>
      )}
    </div>
  ) : null;

  const empresaInfoBlock = (align: 'left' | 'center' | 'right') => (
    <div style={{ textAlign: align, minWidth: 0 }}>
      <div
        style={{
          fontSize: `${sizeNombre}px`,
          fontWeight: 900,
          letterSpacing: '-0.02em',
          textTransform: 'uppercase',
          color: headerTitleColor,
          lineHeight: 1.15,
        }}
      >
        {empresa.nombreEmpresa || 'MI EMPRESA DE TRANSPORTE'}
      </div>
      <div
        style={{
          fontSize: `${sizeSubHeader}px`,
          color: headerSubColor,
          marginTop: '3px',
          fontWeight: 700,
        }}
      >
        {empresa.rif ? `RIF: ${empresa.rif}` : 'RIF: No registrado'}
        {config.subtitulo ? `  •  ${config.subtitulo}` : ''}
      </div>
      {config.mostrarContacto && (empresa.telefono || empresa.email) && (
        <div
          style={{
            fontSize: `${Math.max(9.5, sizeSubHeader - 0.5)}px`,
            color: headerSubColor,
            opacity: 0.92,
            marginTop: '2px',
            fontWeight: 500,
          }}
        >
          {[empresa.telefono, empresa.email].filter(Boolean).join('  |  ')}
        </div>
      )}
    </div>
  );

  const badgeReciboBlock = (align: 'left' | 'center' | 'right') => (
    <div style={{ textAlign: align, flexShrink: 0 }}>
      <div
        style={{
          display: 'inline-block',
          background: esLimpio ? accent : 'rgba(255,255,255,0.18)',
          border: esLimpio ? `1px solid ${accent}` : '1px solid rgba(255,255,255,0.35)',
          color: esLimpio ? '#ffffff' : headerTitleColor,
          fontSize: `${Math.max(10, sizeSubHeader - 0.5)}px`,
          fontWeight: 800,
          padding: '3px 10px',
          borderRadius: '6px',
          letterSpacing: '0.04em',
        }}
      >
        RECIBO #{datos.numeroRecibo}
      </div>
      <div
        style={{
          fontSize: `${sizeSubHeader}px`,
          color: headerTitleColor,
          fontWeight: 700,
          marginTop: '4px',
        }}
      >
        {datos.semanaTexto}
      </div>
      {datos.fechaEmision && (
        <div
          style={{
            fontSize: `${Math.max(9.5, sizeSubHeader - 1)}px`,
            color: headerSubColor,
            opacity: 0.92,
            marginTop: '2px',
            fontWeight: 600,
          }}
        >
          Emitido: {datos.fechaEmision}
        </div>
      )}
    </div>
  );

  // RENDERIZADORES DE CADA SECCIÓN (para reordenar libremente)
  const renderProductor = () => (
    <div
      key="productor"
      style={{
        background: '#f8fafc',
        border: '1px solid #e2e8f0',
        borderRadius: '10px',
        padding: config.densidad === 'compacto' ? '8px 12px' : '11px 14px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        flexWrap: 'wrap',
        gap: '10px',
      }}
    >
      <div>
        <div style={{ fontSize: '9.5px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
          Productor / Propietario
        </div>
        <div style={{ fontSize: `${Math.max(12, sizeBody + 2)}px`, fontWeight: 800, color: bodyTextColor, marginTop: '1px' }}>
          {datos.propietarioNombre}
        </div>
        <div style={{ fontSize: `${sizeBody}px`, color: '#334155', fontWeight: 600, marginTop: '2px' }}>
          Finca: <strong style={{ color: bodyTextColor }}>{datos.fincaNombre}</strong>
          {datos.cedulaRif && datos.cedulaRif !== 'N/A' ? `  •  CI/RIF: ${datos.cedulaRif}` : ''}
        </div>
      </div>

      {config.mostrarDatosBancarios && (datos.bancoNombre || datos.numeroCuenta || datos.pagoMovil) && (
        <div style={{ textAlign: 'right', fontSize: '11px', color: '#475569' }}>
          <div style={{ fontSize: '9.5px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
            Datos Bancarios
          </div>
          {datos.bancoNombre && <div style={{ fontWeight: 700, color: '#1e293b' }}>{datos.bancoNombre}</div>}
          {datos.numeroCuenta && datos.numeroCuenta !== 'N/A' && (
            <div style={{ fontFamily: 'monospace', fontSize: '10.5px' }}>{datos.numeroCuenta}</div>
          )}
          {datos.pagoMovil && (
            <div style={{ fontFamily: 'monospace', fontSize: '10.5px' }}>PM: {datos.pagoMovil}</div>
          )}
        </div>
      )}
    </div>
  );

  const renderDesglose = () => {
    if (!config.mostrarDesgloseDiario) return null;
    const diasList = datos.detalleDiario || [];

    return (
      <div key="desglose">
        <div
          style={{
            fontSize: '10px',
            fontWeight: 800,
            color: '#475569',
            textTransform: 'uppercase',
            letterSpacing: '0.04em',
            marginBottom: '6px',
          }}
        >
          Detalle Diario de Recolección {hasBufala && hasVaca ? '(Vaca y Búfala)' : hasBufala ? '(Búfala)' : ''}
        </div>

        <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden' }}>
          {config.formatoTablaDiaria === 'horizontal-matriz' ? (
            /* MATRIZ HORIZONTAL POR DÍAS (Lun | Mar | Mié | ... | Total) */
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: fontTable }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                    <th style={{ padding: cellPad, textAlign: 'left', fontWeight: 800, color: '#334155' }}>Tipo</th>
                    {diasList.map((d, idx) => {
                      const f = formatFechaCorta(d.fecha);
                      return (
                        <th
                          key={idx}
                          style={{ padding: cellPad, textAlign: 'center', fontWeight: 800, color: '#334155', whiteSpace: 'nowrap' }}
                        >
                          <div>{f.dia}</div>
                          <div style={{ fontSize: '9px', fontWeight: 600, color: '#64748b' }}>{f.ddmm}</div>
                        </th>
                      );
                    })}
                    <th style={{ padding: cellPad, textAlign: 'right', fontWeight: 800, color: '#0369a1' }}>Total L</th>
                    {config.mostrarPrecioUnitario && (
                      <th style={{ padding: cellPad, textAlign: 'right', fontWeight: 800, color: '#334155' }}>Precio</th>
                    )}
                    <th style={{ padding: cellPad, textAlign: 'right', fontWeight: 800, color: '#0f172a' }}>Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.cargandoDetalle ? (
                    <tr>
                      <td
                        colSpan={diasList.length + (config.mostrarPrecioUnitario ? 4 : 3)}
                        style={{ padding: '14px', textAlign: 'center', color: '#64748b', fontStyle: 'italic' }}
                      >
                        Cargando desglose diario...
                      </td>
                    </tr>
                  ) : diasList.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        style={{ padding: '12px', textAlign: 'center', color: '#94a3b8', fontStyle: 'italic' }}
                      >
                        Sin entregas diarias detalladas para esta semana.
                      </td>
                    </tr>
                  ) : (
                    <>
                      {hasVaca && (
                        <tr style={{ borderBottom: hasBufala || hasAcida ? '1px solid #f1f5f9' : 'none' }}>
                          <td style={{ padding: cellPad }}>
                            <span style={{ background: '#e0f2fe', color: '#0369a1', fontWeight: 800, fontSize: '10px', padding: '2px 7px', borderRadius: '999px' }}>
                              Vaca
                            </span>
                          </td>
                          {diasList.map((d, idx) => (
                            <td key={idx} style={{ padding: cellPad, textAlign: 'center', fontFamily: 'monospace', fontWeight: d.litrosVaca > 0 ? 700 : 400, color: d.litrosVaca > 0 ? '#0f172a' : '#cbd5e1' }}>
                              {d.litrosVaca > 0 ? d.litrosVaca.toLocaleString('es-VE') : '—'}
                            </td>
                          ))}
                          <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: '#0369a1' }}>
                            {litrosVacaResumen.toLocaleString('es-VE')}
                          </td>
                          {config.mostrarPrecioUnitario && (
                            <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                              ${(datos.precioLitroVacaUSD || 0).toFixed(4)}
                            </td>
                          )}
                          <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: '#0f172a' }}>
                            ${subtotalVacaResumen.toFixed(2)}
                          </td>
                        </tr>
                      )}
                      {hasBufala && (
                        <tr style={{ background: '#faf5ff', borderBottom: hasAcida ? '1px solid #f1f5f9' : 'none' }}>
                          <td style={{ padding: cellPad }}>
                            <span style={{ background: '#f3e8ff', color: '#7e22ce', fontWeight: 800, fontSize: '10px', padding: '2px 7px', borderRadius: '999px' }}>
                              Búfala
                            </span>
                          </td>
                          {diasList.map((d, idx) => (
                            <td key={idx} style={{ padding: cellPad, textAlign: 'center', fontFamily: 'monospace', fontWeight: d.litrosBufala > 0 ? 700 : 400, color: d.litrosBufala > 0 ? '#6b21a8' : '#d8b4fe' }}>
                              {d.litrosBufala > 0 ? d.litrosBufala.toLocaleString('es-VE') : '—'}
                            </td>
                          ))}
                          <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: '#7e22ce' }}>
                            {litrosBufalaResumen.toLocaleString('es-VE')}
                          </td>
                          {config.mostrarPrecioUnitario && (
                            <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', color: '#6b21a8' }}>
                              ${(datos.precioLitroBufalaUSD || 0).toFixed(4)}
                            </td>
                          )}
                          <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: '#6b21a8' }}>
                            ${subtotalBufalaResumen.toFixed(2)}
                          </td>
                        </tr>
                      )}
                      {hasAcida && (
                        <tr style={{ background: '#fef2f2' }}>
                          <td style={{ padding: cellPad }}>
                            <span style={{ background: '#fee2e2', color: '#b91c1c', fontWeight: 800, fontSize: '10px', padding: '2px 7px', borderRadius: '999px' }}>
                              Ácida
                            </span>
                          </td>
                          {diasList.map((d, idx) => (
                            <td key={idx} style={{ padding: cellPad, textAlign: 'center', fontFamily: 'monospace', fontWeight: d.litrosAcida > 0 ? 700 : 400, color: d.litrosAcida > 0 ? '#b91c1c' : '#fecaca' }}>
                              {d.litrosAcida > 0 ? d.litrosAcida.toLocaleString('es-VE') : '—'}
                            </td>
                          ))}
                          <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: '#b91c1c' }}>
                            {(datos.totalLitrosAcidos || 0).toLocaleString('es-VE')}
                          </td>
                          {config.mostrarPrecioUnitario && (
                            <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', color: '#b91c1c' }}>
                              ${(datos.precioLitroAcidaUSD || 0).toFixed(4)}
                            </td>
                          )}
                          <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: '#b91c1c' }}>
                            ${((datos.totalLitrosAcidos || 0) * (datos.precioLitroAcidaUSD || 0)).toFixed(2)}
                          </td>
                        </tr>
                      )}
                    </>
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            /* TABLA VERTICAL CLÁSICA (1 fila por día/tipo) */
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: fontTable }}>
              <thead>
                <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                  <th style={{ padding: cellPad, textAlign: 'left', fontWeight: 800, color: '#334155' }}>Día</th>
                  {(hasBufala || hasAcida) && (
                    <th style={{ padding: cellPad, textAlign: 'left', fontWeight: 800, color: '#334155' }}>Tipo</th>
                  )}
                  <th style={{ padding: cellPad, textAlign: 'right', fontWeight: 800, color: '#334155' }}>Litros</th>
                  {config.mostrarPrecioUnitario && (
                    <th style={{ padding: cellPad, textAlign: 'right', fontWeight: 800, color: '#334155' }}>Precio/L</th>
                  )}
                  <th style={{ padding: cellPad, textAlign: 'right', fontWeight: 800, color: '#334155' }}>Subtotal</th>
                </tr>
              </thead>
              <tbody>
                {datos.cargandoDetalle ? (
                  <tr>
                    <td
                      colSpan={3 + (hasBufala || hasAcida ? 1 : 0) + (config.mostrarPrecioUnitario ? 1 : 0)}
                      style={{ padding: '14px', textAlign: 'center', color: '#64748b', fontStyle: 'italic' }}
                    >
                      Cargando desglose diario de entregas...
                    </td>
                  </tr>
                ) : filasDiarias.length === 0 ? (
                  <tr>
                    <td
                      colSpan={3 + (hasBufala || hasAcida ? 1 : 0) + (config.mostrarPrecioUnitario ? 1 : 0)}
                      style={{ padding: '12px', textAlign: 'center', color: '#94a3b8', fontStyle: 'italic' }}
                    >
                      Sin entregas diarias detalladas para esta semana.
                    </td>
                  </tr>
                ) : (
                  filasDiarias.map((f, i) => {
                    const badgeBg = f.tipo === 'BUFALA' ? '#f3e8ff' : f.tipo === 'ACIDA' ? '#fef2f2' : '#e0f2fe';
                    const badgeColor = f.tipo === 'BUFALA' ? '#7e22ce' : f.tipo === 'ACIDA' ? '#b91c1c' : '#0369a1';
                    const badgeText = f.tipo === 'BUFALA' ? 'Búfala' : f.tipo === 'ACIDA' ? 'Ácida' : 'Vaca';
                    return (
                      <tr
                        key={f.key}
                        style={{
                          borderBottom: i === filasDiarias.length - 1 ? 'none' : '1px solid #f1f5f9',
                          background: i % 2 === 1 ? '#fafafa' : '#ffffff',
                        }}
                      >
                        <td style={{ padding: cellPad, fontWeight: 700, color: '#1e293b' }}>{f.fechaLabel}</td>
                        {(hasBufala || hasAcida) && (
                          <td style={{ padding: cellPad }}>
                            <span
                              style={{
                                display: 'inline-block',
                                fontSize: '9.5px',
                                fontWeight: 800,
                                padding: '1px 7px',
                                borderRadius: '999px',
                                background: badgeBg,
                                color: badgeColor,
                              }}
                            >
                              {badgeText}
                            </span>
                          </td>
                        )}
                        <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#0369a1' }}>
                          {f.litros.toLocaleString('es-VE')} L
                        </td>
                        {config.mostrarPrecioUnitario && (
                          <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                            ${f.precio.toFixed(4)}
                          </td>
                        )}
                        <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: '#0f172a' }}>
                          ${f.subtotal.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  };

  const renderResumen = () => (
    <div key="resumen" style={{ border: '1.5px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: fontTable }}>
        <tbody>
          {hasVaca && litrosVacaResumen > 0 && (
            <tr style={{ borderBottom: '1px solid #f1f5f9' }}>
              <td style={{ padding: cellPad, color: '#475569', fontWeight: 600 }}>
                {hasBufala ? 'Leche de Vaca' : 'Total Litros Recolectados'}{' '}
                <span style={{ color: '#64748b', fontFamily: 'monospace', fontSize: '10.5px' }}>
                  ({litrosVacaResumen.toLocaleString('es-VE')} L
                  {config.mostrarPrecioUnitario ? ` × $${(datos.precioLitroVacaUSD || 0).toFixed(4)}` : ''})
                </span>
              </td>
              <td style={{ padding: cellPad, textAlign: 'right', fontWeight: 800, fontFamily: 'monospace', color: '#0f172a' }}>
                ${(hasBufala ? subtotalVacaResumen : datos.totalBrutoUSD).toFixed(2)}
              </td>
            </tr>
          )}

          {hasBufala && litrosBufalaResumen > 0 && (
            <tr style={{ borderBottom: '1px solid #f1f5f9', background: '#faf5ff' }}>
              <td style={{ padding: cellPad, color: '#6b21a8', fontWeight: 700 }}>
                Leche de Búfala{' '}
                <span style={{ color: '#7e22ce', fontFamily: 'monospace', fontSize: '10.5px' }}>
                  ({litrosBufalaResumen.toLocaleString('es-VE')} L
                  {config.mostrarPrecioUnitario ? ` × $${(datos.precioLitroBufalaUSD || 0).toFixed(4)}` : ''})
                </span>
              </td>
              <td style={{ padding: cellPad, textAlign: 'right', fontWeight: 800, fontFamily: 'monospace', color: '#6b21a8' }}>
                ${subtotalBufalaResumen.toFixed(2)}
              </td>
            </tr>
          )}

          {hasBufala && hasVaca && (
            <tr style={{ borderBottom: '1px solid #e2e8f0', background: '#f8fafc' }}>
              <td style={{ padding: cellPad, color: '#334155', fontWeight: 800 }}>
                Total Bruto ({datos.totalLitros.toLocaleString('es-VE')} Lts):
              </td>
              <td style={{ padding: cellPad, textAlign: 'right', fontWeight: 800, fontFamily: 'monospace', color: '#0f172a' }}>
                ${datos.totalBrutoUSD.toFixed(2)} USD
              </td>
            </tr>
          )}

          {config.mostrarAdelantos && datos.totalAdelantosUSD > 0 && (
            <tr style={{ borderBottom: '1px solid #fee2e2', background: '#fff5f5' }}>
              <td style={{ padding: cellPad, color: '#dc2626', fontWeight: 700 }}>
                (-) Deducción Adelantos / Préstamos:
              </td>
              <td style={{ padding: cellPad, textAlign: 'right', color: '#dc2626', fontWeight: 800, fontFamily: 'monospace' }}>
                -${datos.totalAdelantosUSD.toFixed(2)} USD
              </td>
            </tr>
          )}

          <tr style={{ background: '#ecfdf5', borderTop: '2px solid #a7f3d0' }}>
            <td style={{ padding: '9px 12px', color: '#065f46', fontSize: '12.5px', fontWeight: 900 }}>
              NETO A PAGAR (USD):
            </td>
            <td style={{ padding: '9px 12px', textAlign: 'right', color: '#059669', fontSize: '15.5px', fontWeight: 900, fontFamily: 'monospace' }}>
              ${datos.totalNetoUSD.toFixed(2)} USD
            </td>
          </tr>

          {config.mostrarEquivalenteBs && (
            <tr style={{ background: '#fffbeb' }}>
              <td style={{ padding: '7px 12px 9px 12px', color: '#92400e', fontSize: '11px', fontWeight: 700 }}>
                Tasa BCV: {datos.tasaBCV.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs/$
              </td>
              <td style={{ padding: '7px 12px 9px 12px', textAlign: 'right', color: '#b45309', fontSize: '13.5px', fontWeight: 900, fontFamily: 'monospace' }}>
                Bs. {datos.totalNetoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );

  const renderFirmas = () => {
    if (!datos.referenciaPago && !config.mostrarFirmas) return null;
    return (
      <div key="firmas" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {datos.referenciaPago && (
          <div
            style={{
              fontSize: '11.5px',
              color: '#047857',
              background: '#ecfdf5',
              border: '1px solid #a7f3d0',
              padding: '7px 12px',
              borderRadius: '8px',
              fontWeight: 700,
            }}
          >
            Ref. de Pago Bancario: <strong>{datos.referenciaPago}</strong>
          </div>
        )}
        {config.mostrarFirmas && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '24px',
              marginTop: '14px',
              paddingTop: '10px',
            }}
          >
            <div style={{ textAlign: 'center' }}>
              <div style={{ borderTop: '1px solid #94a3b8', paddingTop: '5px', fontSize: '10.5px', color: '#475569', fontWeight: 700 }}>
                Por {empresa.nombreEmpresa || 'La Empresa'}
              </div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div style={{ borderTop: '1px solid #94a3b8', paddingTop: '5px', fontSize: '10.5px', color: '#475569', fontWeight: 700 }}>
                Recibido Conforme ({datos.propietarioNombre})
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderSectionById = (id: ReciboSeccionId) => {
    switch (id) {
      case 'productor':
        return renderProductor();
      case 'desglose':
        return renderDesglose();
      case 'resumen':
        return renderResumen();
      case 'firmas':
        return renderFirmas();
      default:
        return null;
    }
  };

  const orden = config.ordenSecciones || DEFAULT_ORDEN_SECCIONES;

  return (
    <div
      id={containerId}
      className="recibo-visual-root"
      style={{
        background: '#ffffff',
        border: '1.5px solid #cbd5e1',
        borderRadius: '14px',
        overflow: 'hidden',
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        color: bodyTextColor,
        boxShadow: '0 6px 20px rgba(15, 23, 42, 0.06)',
        width: '100%',
      }}
    >
      {/* ENCABEZADO PERSONALIZABLE */}
      <div
        style={{
          background: esLimpio ? '#ffffff' : accent,
          color: headerTitleColor,
          borderBottom: esLimpio ? `3px solid ${accent}` : 'none',
          padding: padHeader,
        }}
      >
        {config.posicionLogo === 'centro' ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', textAlign: 'center' }}>
            {logoBox}
            {empresaInfoBlock('center')}
            <div style={{ marginTop: '2px' }}>{badgeReciboBlock('center')}</div>
          </div>
        ) : config.posicionLogo === 'derecha' ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            {badgeReciboBlock('left')}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
              {empresaInfoBlock('right')}
              {logoBox}
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
              {logoBox}
              {empresaInfoBlock('left')}
            </div>
            {badgeReciboBlock('right')}
          </div>
        )}
      </div>

      {/* CUERPO DEL RECIBO */}
      <div style={{ padding: padBody, display: 'flex', flexDirection: 'column', gap: gapSec }}>
        {/* TÍTULO Y DIRECCIÓN */}
        <div
          style={{
            display: 'flex',
            flexDirection: config.alineacionTitulo === 'centro' ? 'column' : 'row',
            justifyContent:
              config.alineacionTitulo === 'derecha'
                ? 'flex-end'
                : config.alineacionTitulo === 'centro'
                ? 'center'
                : 'space-between',
            alignItems: config.alineacionTitulo === 'centro' ? 'center' : 'center',
            flexWrap: 'wrap',
            gap: '6px',
            paddingBottom: '9px',
            borderBottom: '1px solid #e2e8f0',
            textAlign: config.alineacionTitulo === 'centro' ? 'center' : config.alineacionTitulo === 'derecha' ? 'right' : 'left',
          }}
        >
          <div
            style={{
              fontSize: `${sizeTituloRecibo}px`,
              fontWeight: 900,
              color: tituloReciboColor,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
            }}
          >
            {config.titulo || DEFAULT_RECIBO_CONFIG.titulo}
          </div>
          {config.mostrarDireccion && empresa.direccion && (
            <div style={{ fontSize: '10.5px', color: '#64748b' }}>{empresa.direccion}</div>
          )}
        </div>

        {/* SECCIONES EN LAYOUT VERTICAL O HORIZONTAL (SIEMPRE RESPETANDO ordenSecciones) */}
        {esHorizontal && config.layoutHorizontal === 'dos-columnas' ? (() => {
          const visibles = orden.filter((secId) => {
            if (secId === 'desglose') return config.mostrarDesgloseDiario;
            if (secId === 'firmas') return Boolean(datos.referenciaPago || config.mostrarFirmas);
            return true;
          });

          // Si firmas es el último (o primero), renderizarlo a ancho completo para que las líneas de firma luzcan limpias;
          // el resto se dispone en columnas de izquierda a derecha en el orden exacto de ordenSecciones.
          const firmasPrimero = visibles[0] === 'firmas';
          const firmasUltimo = visibles.length > 1 && visibles[visibles.length - 1] === 'firmas';
          const enColumnas = visibles.filter((id, idx) => {
            if (id === 'firmas' && ((firmasPrimero && idx === 0) || (firmasUltimo && idx === visibles.length - 1))) {
              return false;
            }
            return true;
          });

          const getColWeight = (id: ReciboSeccionId) => {
            if (id === 'desglose') return config.formatoTablaDiaria === 'horizontal-matriz' ? '2.2fr' : '1.5fr';
            if (id === 'resumen') return '1.25fr';
            if (id === 'productor') return '1fr';
            return '1fr';
          };

          const gridTemplateColumns = enColumnas.map(getColWeight).join(' ');

          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: gapSec }}>
              {firmasPrimero && renderFirmas()}
              {enColumnas.length > 0 && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns,
                    gap: gapSec,
                    alignItems: 'start',
                  }}
                >
                  {enColumnas.map((secId) => (
                    <div key={secId} style={{ minWidth: 0 }}>
                      {renderSectionById(secId)}
                    </div>
                  ))}
                </div>
              )}
              {firmasUltimo && renderFirmas()}
            </div>
          );
        })() : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: gapSec }}>
            {orden.map((secId) => renderSectionById(secId))}
          </div>
        )}

        {/* NOTA AL PIE */}
        {config.notaPie && (
          <div
            style={{
              textAlign: 'center',
              fontSize: '10.5px',
              color: '#64748b',
              fontStyle: 'italic',
              paddingTop: '8px',
              borderTop: '1px dashed #e2e8f0',
            }}
          >
            {config.notaPie}
          </div>
        )}
      </div>
    </div>
  );
};

export default ReciboLiquidacionVisual;
