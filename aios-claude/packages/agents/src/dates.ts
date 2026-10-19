import { daysUntil } from '@aios/portfolio';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b(?!\s*\((?:Sun|Mon|Tue|Wed|Thu|Fri|Sat))/g;

/**
 * Labels every ISO date in model context with its weekday and distance from today
 * ("2026-11-07 (Saturday, in 20 days)"). Local models answer calendar questions
 * by guessing — measured: wrong weekdays and a 56-day gap that is really 51 — so
 * the arithmetic is done here and the model only has to read it.
 */
export function annotateDates(text: string, today = new Date()): string {
  return text.replace(ISO_DATE, (iso, y: string, m: string, d: string) => {
    const date = new Date(Number(y), Number(m) - 1, Number(d));
    if (date.getMonth() !== Number(m) - 1) return iso;
    const days = daysUntil(iso, today);
    const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : days > 0 ? `in ${days} days` : `${-days} days ago`;
    return `${iso} (${WEEKDAYS[date.getDay()]}, ${when})`;
  });
}
