/** Utilitas waktu & zona waktu (NFR-CMP-05: simpan UTC, tampilkan sesuai zona lokasi). */

export function nowIso(): string {
  return new Date().toISOString();
}
export function iso(date: Date | number = Date.now()): string {
  return new Date(date).toISOString();
}

const partsCache = new Map<string, Intl.DateTimeFormat>();
function dtf(timeZone: string): Intl.DateTimeFormat {
  let f = partsCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    });
    partsCache.set(timeZone, f);
  }
  return f;
}

export type Zoned = { year: number; month: number; day: number; hour: number; minute: number; second: number; date: string; time: string };

/** Pecah waktu UTC ke komponen lokal zona tertentu. */
export function toZoned(date: Date | string | number, timeZone: string): Zoned {
  const d = date instanceof Date ? date : new Date(date);
  const parts = dtf(timeZone).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  const year = get("year"), month = get("month"), day = get("day");
  const hour = get("hour") % 24, minute = get("minute"), second = get("second");
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateStr = `${year}-${pad(month)}-${pad(day)}`;
  return { year, month, day, hour, minute, second, date: dateStr, time: `${pad(hour)}:${pad(minute)}` };
}

/** Offset UTC (menit) untuk zona pada tanggal tertentu. */
export function tzOffsetMinutes(date: Date | string, timeZone: string): number {
  const d = date instanceof Date ? date : new Date(date);
  const z = toZoned(d, timeZone);
  const asUtc = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second);
  return (asUtc - d.getTime()) / 60000;
}

/** Konversi waktu lokal (tanggal + HH:MM) pada zona tertentu menjadi Date UTC. */
export function zonedTimeToUtc(dateStr: string, hhmm: string, timeZone: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm, 0);
  const offset = tzOffsetMinutes(new Date(guess), timeZone);
  return new Date(guess - offset * 60000);
}

/** Tanggal lokal (YYYY-MM-DD) dari sebuah timestamp. */
export function localDate(date: Date | string | number, timeZone: string): string {
  return toZoned(date, timeZone).date;
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function minutesFromHHMM(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h % 24) * 60 + (m || 0);
}

/** Selisih hari antara dua tanggal YYYY-MM-DD (inklusif bila sama = 1). */
export function daysBetween(start: string, end: string): number {
  const a = Date.parse(start + "T00:00:00Z"), b = Date.parse(end + "T00:00:00Z");
  return Math.round((b - a) / 86400000) + 1;
}

export function eachDate(start: string, end: string, max = 400): string[] {
  const out: string[] = [];
  let cur = start;
  while (cur <= end && out.length < max) { out.push(cur); cur = addDays(cur, 1); }
  return out;
}

export function monthRange(month: string): { start: string; end: string } {
  // month = YYYY-MM
  const [y, m] = month.split("-").map(Number);
  const start = `${month}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start, end: `${month}-${String(lastDay).padStart(2, "0")}` };
}

export function isWeekend(dateStr: string): boolean {
  const d = new Date(dateStr + "T00:00:00Z").getUTCDay();
  return d === 0 || d === 6;
}

/** Format durasi menit -> "8j 15m" */
export function formatDuration(minutes: number): string {
  if (!minutes || minutes <= 0) return "0j";
  const h = Math.floor(minutes / 60), m = Math.round(minutes % 60);
  return m ? `${h}j ${m}m` : `${h}j`;
}

export function dayName(dateStr: string): string {
  const names = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
  return names[new Date(dateStr + "T00:00:00Z").getUTCDay()];
}
