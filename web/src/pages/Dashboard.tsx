/** Dashboard real-time: ringkasan kehadiran, tren, per departemen (FR-DSH-01). */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg, STATUS_COLOR, STATUS_LABEL, type DashboardSummary } from "../lib/api";
import { useToast } from "../lib/router";
import { useEvents } from "../lib/events";
import { Card, EmptyState, PageHeader, Spinner, StatCard, Avatar, Badge } from "../components/ui";
import { Donut, Legend, TrendChart } from "../components/charts";
import { fmtDateLong, fmtTime } from "../lib/format";
import { useAuth, canPerm } from "../lib/auth";

export function DashboardPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const allowed = canPerm(user, "dashboard");
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [trend, setTrend] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [date, setDate] = useState("");
  const [department, setDepartment] = useState("");
  const [location, setLocation] = useState("");
  const [departments, setDepartments] = useState<any[]>([]);
  const [locations, setLocations] = useState<any[]>([]);

  const load = useCallback(async () => {
    const qs = new URLSearchParams();
    if (date) qs.set("date", date);
    if (department) qs.set("department_id", department);
    if (location) qs.set("location_id", location);
    const [s, t] = await Promise.all([
      api<DashboardSummary>(`/api/dashboard/summary?${qs}`),
      api<{ items: any[] }>(`/api/dashboard/trend?days=14${department ? `&department_id=${department}` : ""}${location ? `&location_id=${location}` : ""}`),
    ]);
    setSummary(s);
    setTrend(t.items);
  }, [date, department, location]);

  useEffect(() => {
    if (!allowed) { setLoading(false); return; }
    setLoading(true);
    load().catch((e) => toast(errMsg(e), "error")).finally(() => setLoading(false));
  }, [load, allowed]);

  useEffect(() => {
    if (!allowed) return;
    api<{ items: any[] }>("/api/departments").then((d) => setDepartments(d.items)).catch(() => {});
    api<{ items: any[] }>("/api/locations").then((d) => setLocations(d.items)).catch(() => {});
  }, [allowed]);

  const refreshTimer = React.useRef<any>(null);
  useEvents((event) => {
    if (event !== "attendance") return;
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => { load().catch(() => {}); }, 1200);
  }, [], allowed);

  if (!allowed) {
    return (
      <div>
        <PageHeader title="Dashboard" subtitle="Ringkasan kehadiran tim" />
        <Card className="card-pad">
          <EmptyState title="Dashboard khusus atasan/HRD" description="Akun Anda tidak memiliki akses ke dashboard. Gunakan menu Beranda untuk melihat presensi Anda." />
        </Card>
      </div>
    );
  }
  if (loading && !summary) return <Spinner label="Memuat dashboard..." />;
  if (!summary) return <EmptyState title="Gagal memuat dashboard" />;

  const s = summary;
  const segments = [
    { label: "Tepat waktu", value: s.on_time, color: "#10b981" },
    { label: "Terlambat", value: s.late, color: "#f59e0b" },
    { label: "Izin/Cuti", value: s.leave, color: "#8b5cf6" },
    { label: "Alpa", value: s.absent, color: "#ef4444" },
    { label: "Perlu review", value: s.pending_review, color: "#eab308" },
    { label: "Libur", value: s.holiday, color: "#cbd5e1" },
  ].filter((x) => x.value > 0);

  return (
    <div>
      <PageHeader
        title={`Halo, ${user?.employee_name?.split(" ")[0] ?? "Tim"} 👋`}
        subtitle={<>Ringkasan kehadiran untuk <span className="font-medium text-slate-700">{fmtDateLong(s.date)}</span></>}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" className="input !w-auto" value={date} onChange={(e) => setDate(e.target.value)} placeholder="Hari ini" />
            <select className="input !w-auto" value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">Semua departemen</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select className="input !w-auto" value={location} onChange={(e) => setLocation(e.target.value)}>
              <option value="">Semua lokasi</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Hadir" value={s.present} hint={`dari ${s.total_employees} karyawan`} tone="success" />
        <StatCard label="Terlambat" value={s.late} hint="perlu perhatian" tone={s.late ? "warning" : "default"} />
        <StatCard label="Alpa" value={s.absent} hint="tanpa keterangan" tone={s.absent ? "danger" : "default"} />
        <StatCard label="Izin/Cuti" value={s.leave} hint="disetujui" tone="info" />
        <StatCard label="Lembur" value={s.overtime} hint={`${s.early_leave} pulang cepat`} />
        {canPerm(user, "anomalies") && (
          <StatCard label="Perlu Review" value={s.pending_review} hint={`${s.anomalies.rejected_scans_today} scan gagal`} tone={s.pending_review ? "warning" : "default"} />
        )}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="card-pad lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold text-slate-900">Tren 14 Hari</h3>
              <p className="text-xs text-slate-500">Kehadiran, keterlambatan, alpa, dan izin per hari</p>
            </div>
            <Legend items={[
              { label: "Hadir", color: "#10b981" },
              { label: "Terlambat", color: "#f59e0b" },
              { label: "Alpa", color: "#ef4444" },
              { label: "Izin/Cuti", color: "#8b5cf6" },
            ]} />
          </div>
          {trend.length ? <TrendChart items={trend} /> : <EmptyState title="Belum ada data tren" />}
        </Card>

        <Card className="card-pad">
          <h3 className="font-semibold text-slate-900">Komposisi Hari Ini</h3>
          <p className="text-xs text-slate-500">Status kehadiran {fmtDateLong(s.date)}</p>
          <div className="mt-4 flex flex-col items-center gap-4">
            <Donut
              segments={segments.length ? segments : [{ label: "Belum ada", value: 1, color: "#e2e8f0" }]}
              center={<div><div className="text-2xl font-bold text-slate-900">{s.present}</div><div className="text-[10px] uppercase text-slate-400">hadir</div></div>}
            />
            <div className="w-full space-y-1.5">
              {segments.map((seg) => (
                <div key={seg.label} className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2 text-slate-600">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: seg.color }} />{seg.label}
                  </span>
                  <span className="font-semibold text-slate-800">{seg.value}</span>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="card-pad lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-semibold text-slate-900">Per Departemen</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-slate-100">
                <tr><th className="th">Departemen</th><th className="th text-center">Total</th><th className="th text-center">Hadir</th><th className="th text-center">Terlambat</th><th className="th text-center">Alpa</th><th className="th text-center">Izin/Cuti</th></tr>
              </thead>
              <tbody>
                {s.by_department.map((d) => (
                  <tr key={d.department} className="border-b border-slate-50 last:border-0">
                    <td className="td font-medium">{d.department}</td>
                    <td className="td text-center">{d.total}</td>
                    <td className="td text-center text-emerald-600">{d.present}</td>
                    <td className="td text-center text-amber-600">{d.late}</td>
                    <td className="td text-center text-red-600">{d.absent}</td>
                    <td className="td text-center text-violet-600">{d.leave}</td>
                  </tr>
                ))}
                {!s.by_department.length && <tr><td colSpan={6} className="td text-center text-slate-400">Tidak ada data</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="card-pad">
            <h3 className="font-semibold text-slate-900">Kesehatan Sistem</h3>
            <div className="mt-3 space-y-3 text-sm">
              <div>
                <div className="mb-1 flex justify-between text-slate-600"><span>Enrollment wajah</span><span className="font-semibold">{s.enrollment.percent}%</span></div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${s.enrollment.percent}%` }} /></div>
                <div className="mt-1 text-xs text-slate-400">{s.enrollment.enrolled}/{s.enrollment.total} terdaftar · {s.enrollment.pending_review} menunggu review</div>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Perangkat kiosk online</span>
                <Badge className={s.devices.online > 0 ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}>{s.devices.online}/{s.devices.total}</Badge>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Antrean sync offline</span>
                <Badge className={s.devices.pending_queue ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}>{s.devices.pending_queue} log</Badge>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Persetujuan menunggu</span>
                <a href="#/leaves" className="font-semibold text-brand-600 hover:underline">{s.pending_approvals}</a>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Override manual hari ini</span>
                <span className="font-semibold">{s.anomalies.overrides}</span>
              </div>
            </div>
          </Card>

          <Card className="card-pad">
            <h3 className="mb-2 font-semibold text-slate-900">Aktivitas Terbaru</h3>
            <div className="space-y-2.5">
              {s.recent.map((r) => (
                <div key={r.id} className="flex items-center gap-3">
                  <Avatar name={r.employee_name} src={r.photo_url} size={32} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-slate-700">{r.employee_name}</div>
                    <div className="text-[11px] text-slate-400">{fmtTime(r.event_time)} · {r.type === "in" ? "check-in" : "check-out"} · {r.source}</div>
                  </div>
                  <span className={`badge ${STATUS_COLOR[r.status] ?? "bg-slate-100 text-slate-600"}`}>{STATUS_LABEL[r.status] ?? r.status}</span>
                </div>
              ))}
              {!s.recent.length && <div className="py-4 text-center text-sm text-slate-400">Belum ada aktivitas</div>}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
