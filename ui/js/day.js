// Dates are ISO "YYYY-MM-DD" strings in the computer's local time zone (same as the core).
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = n => String(n).padStart(2, '0');

export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function parse(s) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
export const today = () => iso(new Date());
export function add(s, days) { const d = parse(s); if (!d) return s; d.setDate(d.getDate() + days); return iso(d); }
/** Monday = 0 … Sunday = 6 */
export function weekday(s) { const d = parse(s); return d ? (d.getDay() + 6) % 7 : 0; }
export function between(a, b) { const x = parse(a), y = parse(b); return x && y ? Math.round((y - x) / 86400000) : 0; }
export const year = s => +String(s).slice(0, 4);
export const month = s => +String(s).slice(5, 7);
export const dom = s => +String(s).slice(8, 10);
/** "Fri Nov 06" */
export function short(s) { const d = parse(s); return d ? `${WD[d.getDay()]} ${MON[d.getMonth()]} ${pad(d.getDate())}` : s; }
/** "Nov 6, 2026" */
export function medium(s) { const d = parse(s); return d ? `${MON[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}` : s; }
export const monthShort = m => MON[m - 1];
export const monthLong = m => MONTHS[m - 1];
export const weekdayShort = i => WD[(i + 1) % 7];        // Monday-based index
export function monthTitle(s) { return `${MONTHS[month(s) - 1]} ${year(s)}`; }
export function startOfMonth(s) { return `${String(s).slice(0, 7)}-01`; }
export function addMonths(s, n) { const d = parse(startOfMonth(s)); d.setMonth(d.getMonth() + n); return iso(d); }
export function daysInMonth(s) { const d = parse(startOfMonth(s)); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); }
export const monday = s => add(s, -weekday(s));
/** "9:00 AM" from "09:00" */
export function time12(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return hhmm || '';
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
}

// ---- hour formatting (matches the core's AAPI.fmt) ----
export const round2 = x => Math.sign(x) * Math.round(Math.abs(x) * 100) / 100;
export function fmt(x) {
  const r = round2(x);
  if (r === Math.round(r)) return String(Math.round(r));
  return r.toFixed(2).replace(/0+$/, '');
}
export const hrs = minutes => fmt(minutes / 60);
export const plural = (n, word, many) => `${n} ${n === 1 ? word : (many || word + 's')}`;
