import html2canvas from 'html2canvas';

/**
 * Construye un archivo PDF 1.4 válido (sin dependencias externas) incrustando una imagen JPEG
 * ajustada automáticamente a página A4 Portrait o Landscape según la orientación del recibo.
 */
function buildPdfFromJpeg(
  jpegBytes: Uint8Array,
  imgWidthPx: number,
  imgHeightPx: number,
  landscape: boolean
): Blob {
  // Tamaño A4 en puntos (72 pt = 1 inch)
  const pageW = landscape ? 841.89 : 595.28;
  const pageH = landscape ? 595.28 : 841.89;
  const margin = 24;
  const maxW = pageW - margin * 2;
  const maxH = pageH - margin * 2;

  const scale = Math.min(maxW / imgWidthPx, maxH / imgHeightPx);
  const drawW = imgWidthPx * scale;
  const drawH = imgHeightPx * scale;
  const x = (pageW - drawW) / 2;
  const y = pageH - margin - drawH; // Alinear arriba con margen

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteLength = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    byteLength += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    byteLength += b.length;
  };
  const startObj = (num: number) => {
    offsets[num] = byteLength;
    pushStr(`${num} 0 obj\n`);
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // 1: Catalog
  startObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  startObj(2);
  pushStr('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // 3: Page
  startObj(3);
  pushStr(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] ` +
      `/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // 4: Image XObject (DCTDecode = JPEG)
  startObj(4);
  pushStr(
    `<< /Type /XObject /Subtype /Image /Width ${imgWidthPx} /Height ${imgHeightPx} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  // 5: Page Content Stream
  const contentStream = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm\n/Im0 Do\nQ\n`;
  startObj(5);
  pushStr(`<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);

  // Cross-reference table
  const xrefOffset = byteLength;
  pushStr('xref\n0 6\n0000000000 65535 f \n');
  for (let i = 1; i <= 5; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

  const merged = new Uint8Array(byteLength);
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.length;
  }
  return new Blob([merged], { type: 'application/pdf' });
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function renderElementToCanvas(elementId: string): Promise<HTMLCanvasElement> {
  const el = document.getElementById(elementId);
  if (!el) throw new Error('No se encontró el comprobante para exportar.');
  return html2canvas(el, {
    scale: 2,
    backgroundColor: '#ffffff',
    useCORS: true,
    logging: false,
  });
}

export async function descargarElementoComoPng(elementId: string, filenameBase: string): Promise<void> {
  const canvas = await renderElementToCanvas(elementId);
  const link = document.createElement('a');
  link.download = `${filenameBase}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

export async function descargarElementoComoPdf(
  elementId: string,
  filenameBase: string,
  landscape: boolean
): Promise<void> {
  const canvas = await renderElementToCanvas(elementId);
  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.94);
  const jpegBytes = dataUrlToUint8Array(jpegDataUrl);
  const pdfBlob = buildPdfFromJpeg(jpegBytes, canvas.width, canvas.height, landscape);
  const url = URL.createObjectURL(pdfBlob);
  const link = document.createElement('a');
  link.download = `${filenameBase}.pdf`;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Envía el recibo visual por WhatsApp:
 * - En móvil con soporte Web Share Files: comparte directamente la imagen PNG + texto.
 * - En PC / escritorio: copia la imagen PNG al portapapeles (para pegar con Ctrl+V) y abre WhatsApp.
 */
export async function compartirReciboPorWhatsApp(options: {
  elementId: string;
  filenameBase: string;
  whatsappUrl: string;
  textoResumen: string;
}): Promise<'shared' | 'clipboard_and_whatsapp' | 'downloaded_and_whatsapp'> {
  const canvas = await renderElementToCanvas(options.elementId);
  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo generar la imagen'))), 'image/png');
  });

  // 1. Intentar Web Share API nativo con archivo (móviles Android / iOS)
  try {
    const file = new File([blob], `${options.filenameBase}.png`, { type: 'image/png' });
    if (
      typeof navigator !== 'undefined' &&
      'share' in navigator &&
      'canShare' in navigator &&
      (navigator as any).canShare({ files: [file] })
    ) {
      await (navigator as any).share({
        files: [file],
        title: options.filenameBase,
        text: options.textoResumen,
      });
      return 'shared';
    }
  } catch (err: any) {
    // Si el usuario canceló el diálogo nativo, no abrir otra ventana
    if (err?.name === 'AbortError') return 'shared';
  }

  // 2. Escritorio: copiar imagen PNG al portapapeles y abrir WhatsApp Web/App
  let copiado = false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && 'ClipboardItem' in window) {
      await navigator.clipboard.write([new (window as any).ClipboardItem({ 'image/png': blob })]);
      copiado = true;
    }
  } catch {
    copiado = false;
  }

  if (!copiado) {
    // Fallback: descargar el PNG automáticamente para adjuntarlo
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = `${options.filenameBase}.png`;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  window.open(options.whatsappUrl, '_blank', 'noopener,noreferrer');
  return copiado ? 'clipboard_and_whatsapp' : 'downloaded_and_whatsapp';
}
