/** Komponen UI dasar FaceAttend. */
import React from "react";
import { STATUS_COLOR, STATUS_LABEL } from "../lib/api";
import { initials } from "../lib/format";

export function Card({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={`card ${className}`}>{children}</div>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatCard({ label, value, hint, tone = "default", icon }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: "default" | "success" | "warning" | "danger" | "info"; icon?: React.ReactNode }) {
  const tones: Record<string, string> = {
    default: "text-slate-900", success: "text-emerald-600", warning: "text-amber-600", danger: "text-red-600", info: "text-brand-600",
  };
  return (
    <Card className="card-pad">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
          <div className={`mt-1 text-2xl font-bold ${tones[tone]}`}>{value}</div>
          {hint && <div className="mt-0.5 text-xs text-slate-500">{hint}</div>}
        </div>
        {icon && <div className="rounded-lg bg-slate-50 p-2 text-slate-400">{icon}</div>}
      </div>
    </Card>
  );
}

export function Badge({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <span className={`badge ${className || "bg-slate-100 text-slate-600"}`}>{children}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${STATUS_COLOR[status] ?? "bg-slate-100 text-slate-600"}`}>{STATUS_LABEL[status] ?? status}</span>;
}

export function SourceBadge({ source }: { source: string }) {
  const map: Record<string, string> = {
    online: "bg-emerald-50 text-emerald-700", offline: "bg-sky-50 text-sky-700",
    override: "bg-violet-50 text-violet-700", mobile: "bg-brand-50 text-brand-700",
  };
  return <span className={`badge ${map[source] ?? "bg-slate-100 text-slate-600"}`}>{source}</span>;
}

export function Avatar({ name, src, size = 36 }: { name?: string | null; src?: string | null; size?: number }) {
  if (src) return <img src={src} alt={name ?? ""} className="rounded-full object-cover" style={{ width: size, height: size }} />;
  return (
    <div className="flex items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-700"
      style={{ width: size, height: size, fontSize: size * 0.36 }}>
      {initials(name)}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-10 text-slate-500">
      <svg className="h-5 w-5 animate-spin text-brand-600" viewBox="0 0 24 24" fill="none">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
      </svg>
      <span className="text-sm">{label ?? "Memuat..."}</span>
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
      <div className="rounded-full bg-slate-100 p-3 text-slate-400">
        <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M20 13V7a2 2 0 00-2-2H6a2 2 0 00-2 2v6m16 0v4a2 2 0 01-2 2H6a2 2 0 01-2-2v-4m16 0H4" /></svg>
      </div>
      <div className="font-medium text-slate-700">{title}</div>
      {description && <div className="max-w-md text-sm text-slate-500">{description}</div>}
      {action}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {hint && <div className="mt-1 text-[11px] text-slate-400">{hint}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div className={`fade-up w-full ${wide ? "max-w-3xl" : "max-w-lg"} rounded-t-2xl bg-white shadow-xl sm:rounded-2xl`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <h3 className="font-semibold text-slate-900">{title}</h3>
          <button className="rounded-lg p-1 text-slate-400 hover:bg-slate-100" onClick={onClose} aria-label="Tutup">
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Pagination({ page, limit, total, onPage }: { page: number; limit: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return (
    <div className="flex items-center justify-between gap-2 px-1 py-3 text-sm text-slate-500">
      <span>Menampilkan {total === 0 ? 0 : (page - 1) * limit + 1}–{Math.min(total, page * limit)} dari {total}</span>
      <div className="flex items-center gap-1">
        <button className="btn-secondary !px-2.5 !py-1" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹</button>
        <span className="px-2">Hal {page} / {pages}</span>
        <button className="btn-secondary !px-2.5 !py-1" disabled={page >= pages} onClick={() => onPage(page + 1)}>›</button>
      </div>
    </div>
  );
}

export function Tabs({ tabs, active, onChange }: { tabs: { key: string; label: string; count?: number }[]; active: string; onChange: (k: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
      {tabs.map((t) => (
        <button key={t.key} onClick={() => onChange(t.key)}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${active === t.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
          {t.label}{t.count != null && <span className="ml-1.5 rounded-full bg-slate-200 px-1.5 text-xs">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function ProgressBar({ value, tone = "brand", track = "light" }: { value: number; tone?: "brand" | "emerald" | "amber" | "red"; track?: "light" | "dark" }) {
  const tones = { brand: "bg-brand-500", emerald: "bg-emerald-500", amber: "bg-amber-500", red: "bg-red-500" };
  const tracks = { light: "bg-slate-100", dark: "bg-white/20" };
  return (
    <div className={`h-2 w-full overflow-hidden rounded-full ${tracks[track]}`}>
      <div className={`h-full rounded-full transition-all ${tones[tone]}`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

export function ScorePill({ value, label }: { value: number | null | undefined; label?: string }) {
  if (value == null) return <span className="text-slate-400">-</span>;
  const pct = Math.round(value * 100);
  const tone = value >= 0.8 ? "text-emerald-700 bg-emerald-50" : value >= 0.62 ? "text-amber-700 bg-amber-50" : "text-red-700 bg-red-50";
  return <span className={`badge ${tone}`}>{label ? `${label} ` : ""}{pct}%</span>;
}

export function ConfirmButton({ onConfirm, children, className = "btn-danger", message = "Yakin melanjutkan?" }: { onConfirm: () => void; children: React.ReactNode; className?: string; message?: string }) {
  const [armed, setArmed] = React.useState(false);
  React.useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button className={className} onClick={() => { if (armed) { onConfirm(); setArmed(false); } else setArmed(true); }}>
      {armed ? `Klik lagi: ${message}` : children}
    </button>
  );
}
