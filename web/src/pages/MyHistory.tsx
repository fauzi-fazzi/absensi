/** Riwayat absensi pribadi (US-E04). */
import React, { useEffect, useState } from "react";
import { api, errMsg, STATUS_LABEL, type AttendanceLog } from "../lib/api";
import { useToast } from "../lib/router";
import { Card, EmptyState, PageHeader, Spinner, StatCard, StatusBadge, SourceBadge, ScorePill } from "../components/ui";
import { fmtDate, fmtDuration, fmtTime, todayLocal } from "../lib/format";
import { useAuth } from "../lib/auth";
import { AttendanceCalendar } from "../components/AttendanceCalendar";

export function MyHistoryPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [logs, setLogs] = useState<AttendanceLog[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [last, setLast] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [showCalendar, setShowCalendar] = useState(false);
  const [from, setFrom] = useState(() => {
    const d = new Date(); d.setDate(1);
    const p = (x: number) => String(x).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`;
  });
  const [to, setTo] = useState(todayLocal());

  const [assignments, setAssignments] = useState<any[]>([]);

  useEffect(() => {
    if (!user?.employee_id) return;
    setLoading(true);
    Promise.all([
      api<{ items: AttendanceLog[]; summary: any }>(`/api/attendance/history?employee_id=${user.employee_id}&from=${from}&to=${to}`),
      api<any>("/api/attendance/last-status"),
      api<{ items: any[] }>("/api/field-assignments").catch(() => ({ items: [] as any[] })),
    ]).then(([h, ls, fa]) => { setLogs(h.items); setSummary(h.summary); setLast(ls); setAssignments(fa.items); })
      .catch((e) => toast(errMsg(e), "error"))
      .finally(() => setLoading(false));
  }, [from, to, user?.employee_id]);

  const nowMs = Date.now();
  const activeAssignments = assignments.filter((a) => {
    const start = Date.parse(a.start_at);
    const end = Date.parse(a.end_at);
    return Number.isFinite(start) && Number.isFinite(end) && start <= nowMs && end >= nowMs;
  });

  const grouped = logs.reduce<Record<string, AttendanceLog[]>>((acc, l) => {
    (acc[l.work_date] ??= []).push(l);
    return acc;
  }, {});
  const monthly = summary?.monthly ?? {};
  const leave = summary?.leave ?? {};

  return (
    <div>
      <PageHeader
        title="Riwayat Absensi Saya"
        subtitle="Verifikasi kehadiran, keterlambatan, dan lembur Anda sebelum payroll"
        actions={
          <div className="flex items-center gap-2">
            <button className="btn-secondary" onClick={() => setShowCalendar(!showCalendar)}>
              {showCalendar ? "Tampilan Tabel" : "Tampilan Kalender"}
            </button>
            <input type="date" className="input !w-auto" value={from} onChange={(e) => setFrom(e.target.value)} />
            <span className="text-slate-400">s/d</span>
            <input type="date" className="input !w-auto" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Status Hari Ini" value={last?.last ? (last.last.type === "in" ? "Sudah Check-in" : "Sudah Check-out") : "Belum Absen"} hint={last?.last ? `${fmtTime(last.last.event_time)} · ${STATUS_LABEL[last.last.status]}` : "Silakan absen di halaman Absen Saya"} tone={last?.last ? "success" : "warning"} />
        <StatCard label="Hadir Bulan Ini" value={monthly.present_days ?? 0} hint="hari tercatat" tone="success" />
        <StatCard label="Terlambat" value={monthly.late_days ?? 0} hint="hari" tone={(monthly.late_days ?? 0) > 0 ? "warning" : "default"} />
        <StatCard label="Total Jam Kerja" value={fmtDuration(monthly.work_minutes)} hint={`${fmtDuration(monthly.overtime_minutes)} lembur`} />
        <StatCard label="Sisa Cuti" value={`${leave.remaining ?? 0} hari`} hint={`kuota ${leave.quota ?? 0} hari`} tone="info" />
      </div>

      {last?.today && (
        <Card className="card-pad mt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-slate-800">Ringkasan hari ini · {fmtDate(last.today.work_date ?? todayLocal())}</div>
              <div className="mt-1 flex flex-wrap items-center gap-4 text-sm text-slate-600">
                <span>Shift {last.today.shift_name} ({last.today.shift_start}–{last.today.shift_end})</span>
                <span>Masuk: <b>{last.today.in_time ?? "-"}</b></span>
                <span>Pulang: <b>{last.today.out_time ?? "-"}</b></span>
                <span>Terlambat: <b>{last.today.late_minutes ? `${last.today.late_minutes} mnt` : "-"}</b></span>
                <span>Jam kerja: <b>{fmtDuration(last.today.work_minutes)}</b></span>
              </div>
            </div>
            <StatusBadge status={last.today.status} />
          </div>
        </Card>
      )}

      {activeAssignments.length > 0 && (
        <Card className="card-pad mt-4">
          <h3 className="text-sm font-semibold text-slate-800 mb-2">Penugasan Tugas Luar Aktif</h3>
          <div className="space-y-2">
            {activeAssignments.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-sm bg-slate-50 p-2 rounded">
                <span className="font-medium text-slate-700">
                  {a.label || "Tugas Luar"}
                  {a.location_name ? ` · ${a.location_name}` : a.lat != null ? ` · ${Number(a.lat).toFixed(5)}, ${Number(a.lng).toFixed(5)}` : ""}
                </span>
                <span className="text-xs text-slate-500">{fmtDate(a.start_at)} s/d {fmtDate(a.end_at)}</span>
              </div>
            ))}
            <p className="text-xs text-slate-500">Absensi pada area tugas luar ini otomatis dianggap sah oleh sistem geofence.</p>
          </div>
        </Card>
      )}

      {showCalendar ? (
        <div className="mt-4">
          <AttendanceCalendar logs={logs} month={from.slice(0, 7)} />
        </div>
      ) : (
        <div className="mt-4">
          {loading ? <Spinner /> : Object.keys(grouped).length === 0 ? (
            <Card><EmptyState title="Belum ada riwayat" description="Riwayat absensi pada periode ini kosong." /></Card>
          ) : (
            <div className="space-y-3">
              {Object.entries(grouped).sort((a, b) => b[0].localeCompare(a[0])).map(([date, items]) => (
                <Card key={date} className="overflow-hidden">
                  <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/60 px-4 py-2.5">
                    <div className="text-sm font-semibold text-slate-800">{fmtDate(date)}</div>
                    <div className="flex items-center gap-2">
                      {items.map((i) => <StatusBadge key={i.id} status={i.status} />)}
                    </div>
                  </div>
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-slate-50">
                        <th className="th">Tipe</th><th className="th">Waktu</th><th className="th">Lokasi</th>
                        <th className="th">Skor Wajah</th><th className="th">Liveness</th><th className="th">Sumber</th><th className="th">Catatan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((l) => (
                        <tr key={l.id} className="border-b border-slate-50 last:border-0">
                          <td className="td font-medium">{l.type === "in" ? "Masuk" : "Pulang"}</td>
                          <td className="td">{fmtTime(l.event_time)}</td>
                          <td className="td">{l.location_name ?? "-"}</td>
                          <td className="td"><ScorePill value={l.match_score} /></td>
                          <td className="td"><ScorePill value={l.liveness_score} /></td>
                          <td className="td"><SourceBadge source={l.source} /></td>
                          <td className="td max-w-[300px] truncate text-xs text-slate-500" title={l.notes ?? ""}>{l.notes?.replace(/^flags:[^|]*\|?\s*/, "") ?? "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      <Card className="card-pad mt-4">
        <div className="text-sm text-slate-600">
          Lupa check-out atau data tidak sesuai? Ajukan <a className="link" href="#/my-leave">koreksi absen</a> agar HRD dapat memverifikasi.
        </div>
      </Card>
    </div>
  );
}