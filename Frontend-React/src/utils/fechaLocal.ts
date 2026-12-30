/**
 * Utilidades de fecha en hora LOCAL del dispositivo (ej. Venezuela UTC-4).
 * Evita el desfase +4h de `new Date().toISOString().split('T')[0]` que cambia de día a las 8:00 p.m. VET.
 */
export const formatFechaLocalYMD = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const getHoyLocalYMD = (): string => formatFechaLocalYMD(new Date());
