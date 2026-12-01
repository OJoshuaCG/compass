const MILLISECONDS_PER_MINUTE = 60 * 1000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/**
 * Distancia legible entre `iso` y `now` («en 3 días», «hace 2 horas»). Trunca hacia cero para no
 * prometer más margen del que hay: a 23 h 59 min del plazo se lee «en 23 horas», no «mañana».
 * La fecha exacta se muestra aparte; esto solo ayuda a ver la urgencia de un vistazo.
 */
export function formatRelativeDistance(iso: string, now: Date, locale: string): string {
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return iso;
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const minutes = Math.trunc((target.getTime() - now.getTime()) / MILLISECONDS_PER_MINUTE);
  if (Math.abs(minutes) < MINUTES_PER_HOUR) return formatter.format(minutes, 'minute');
  const hours = Math.trunc(minutes / MINUTES_PER_HOUR);
  if (Math.abs(hours) < HOURS_PER_DAY) return formatter.format(hours, 'hour');
  return formatter.format(Math.trunc(hours / HOURS_PER_DAY), 'day');
}
