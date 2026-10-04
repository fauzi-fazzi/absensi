/** Format tanggal/waktu/nilai untuk UI (Bahasa Indonesia). */
export function fmtDate(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso.length === 10 ? iso + "T00:00:00" : iso);
  if (Number.isNaN(d.getTime())) return "-";
  return new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "short", year: "numeric" }).format(d);
}
export function fmtDateLong(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso.length === 10 ? iso + "T00:00:00" : iso);
  return new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }).format(d);
}
export function fmtTime(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  return new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
}
export function fmtDateTime(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  return `${fmtDate(iso)} ${fmtTime(iso)}`;
}
export function fmtRelative(iso?: string | null): string {
  if (!iso) return "-";
  const diff = Date.now() - Date.parse(iso);
  const min = Math.round(diff / 60000);
  if (min < 1) return "baru saja";
  if (min < 60) return `${min} menit lalu`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} jam lalu`;
  return `${Math.round(h / 24)} hari lalu`;
}
export function fmtDuration(minutes?: number | null): string {
  if (!minutes || minutes <= 0) return "0j";
  const h = Math.floor(minutes / 60), m = Math.round(minutes % 60);
  return m ? `${h}j ${m}m` : `${h}j`;
}
export function fmtNumber(n?: number | null, digits = 0): string {
  if (n == null || Number.isNaN(n)) return "-";
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: digits }).format(n);
}
export function fmtPercent(n?: number | null): string {
  if (n == null) return "-";
  return `${Math.round(n * 100)}%`;
}
export function initials(name?: string | null): string {
  if (!name) return "?";
  return name.split(" ").slice(0, 2).map((s) => s[0]).join("").toUpperCase();
}
export function todayLocal(): string {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function monthLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
export function downloadBlob(data: BlobPart, filename: string, mime = "application/octet-stream") {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
