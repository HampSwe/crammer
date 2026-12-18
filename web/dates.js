// Dates are 'YYYY-MM-DD' strings everywhere; they compare and sort correctly as text.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const pad = n => String(n).padStart(2, '0');
const utc = s => {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

/** Month is 0-based, as in Date. */
export const ymd = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;

export function today() {
  const d = new Date();
  return ymd(d.getFullYear(), d.getMonth(), d.getDate());
}

export const addDays = (s, n) => new Date(utc(s) + n * 864e5).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
/** 0 = Monday … 6 = Sunday. */
export const weekday = s => (new Date(utc(s)).getUTCDay() + 6) % 7;
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
export const monthName = m => MONTHS[m];

export function isoWeek(s) {
  const d = new Date(utc(s));
  d.setUTCDate(d.getUTCDate() + 3 - weekday(s)); // the Thursday of this week
  const jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d - jan4) / 864e5 - 3 + (jan4.getUTCDay() + 6) % 7) / 7);
}

/** Every date from a to b, inclusive. */
export function range(a, b) {
  const out = [];
  for (let d = a; d <= b; d = addDays(d, 1)) out.push(d);
  return out;
}

/** '18 Dec' */
export const short = s => `${+s.slice(8)} ${MONTHS[+s.slice(5, 7) - 1].slice(0, 3)}`;
/** 'Fri 18 Dec 2026' */
export const long = s => `${WEEKDAYS[weekday(s)]} ${short(s)} ${s.slice(0, 4)}`;

/** 80 -> '1h 20m' */
export function duration(minutes) {
  const m = Math.round(minutes);
  if (m < 60) return `${m}m`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;
}

export function inDays(n) {
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`;
}
