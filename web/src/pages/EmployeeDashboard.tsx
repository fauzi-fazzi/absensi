/** Beranda karyawan: pengingat presensi hari ini, ringkasan bulan, notifikasi, dan pengajuan aktif. */
import { useEffect, useState } from "react";
import { api, errMsg, STATUS_LABEL, type AttendanceLog } from "../lib/api";
import { useToast } from "../lib/router";
import { Badge, Card, Spinner, StatCard } from "../components/ui";
import { fmtDate, fmtDuration, fmtTime, monthLocal, todayLocal } from "../lib/format";
import { useAuth } from "../lib/auth";

export function EmployeeDashboardPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<any>(null);
  const [summary, setSummary] = useState<any>(null);
  const [notifs, setNotifs] = useState<any[]>([]);
  const [pending, setPending] = useState({ leaves: 0, fields: 0 });

  const month = monthLocal();
  const from = `${month}-01`;

  useEffect(() => {
    if (!user?.employee_id) return;
    setLoading(true);
    Promise.all([
      api<any>("/api/attendance/last-status"),
      api<any>(`/api/attendance/history?employee_id=${user.employee_id}&from=${from}&to=${todayLocal()}`),
      api<{ items: any[] }>("/api/notifications?limit=6").catch(() => ({ items: [] as any[] })),
      api<{ items: any[] }>("/api/leaves?mine=1&limit=100").catch(() => ({ items: [] as any[] })),
      api<{ items: any[] }>("/api/field-assignment-requests?mine=1").catch(() => ({ items: [] as any[] })),
    ]).then(([ls, h, n, l, f]) => {
      setStatus(ls);
      setSummary(h.summary);
      setNotifs(n.items);
      setPending({
        leaves: (l.items ?? []).filter((x) => ["pending_l1", "pending_security", "pending_hrd"].includes(x.status)).length,
        fields: (f.items ?? []).filter((x) => x.status === "pending").length,
      });
    }).catch((e) => toast(errMsg(e), "error")).finally(() => setLoading(false));
  }, [user?.employee_id]);

  if (loading) return <Spinner label="Menyiapkan beranda..." />;

  const today = status?.today;
  const hasIn = !!today?.in_time;
  const hasOut = !!today?.out_time;
  const monthly = summary?.monthly ?? {};
  const leave = summary?.leave ?? {};

  const state = hasOut ? "done" : hasIn ? "in" : "none";
  const stateText = state === "done" ? "Presensi hari ini selesai" : state === "in" ? "Sudah absen berangkat" : "Belum absen hari ini";
  const stateHint = state === "done"
    ? `Pulang ${today?.out_time} · total ${fmtDuration(today?.work_minutes)} kerja`
    : state === "in"
      ? `Berangkat ${today?.in_time} · jangan lupa absen pulang`
      : "Lakukan absen berangkat saat tiba di kantor";
  const stateTone = state === "done"
    ? { border: "border-emerald-500", icon: "bg-emerald-100 text-emerald-700", badge: "bg-emerald-100 text-emerald-700", hero: "bg-emerald-400/20 text-emerald-50 ring-emerald-300/40" }
    : state === "in"
      ? { border: "border-sky-500", icon: "bg-sky-100 text-sky-700", badge: "bg-sky-100 text-sky-700", hero: "bg-sky-400/20 text-sky-50 ring-sky-300/40" }
      : { border: "border-amber-500", icon: "bg-amber-100 text-amber-700", badge: "bg-amber-100 text-amber-700", hero: "bg-amber-300/20 text-amber-50 ring-amber-200/40" };

  const unread = notifs.filter((n) => !n.is_read).length;
  const markNotifsRead = async () => {
    try {
      await api("/api/notifications/read", { body: {} });
      setNotifs((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    } catch { /* abaikan */ }
  };

  return (
    <div>
      <Card className={`card-pad border-l-4 ${stateTone.border}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className={`flex h-11 w-11 flex-none items-center justify-center rounded-full ${stateTone.icon}`}>
              {state === "done" ? (
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
              ) : (
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path strokeLinecap="round" d="M12 7.5V12l3 2" /></svg>
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Presensi hari ini</span>
                <Badge className={stateTone.badge}>{state === "done" ? "Lengkap" : state === "in" ? "Sudah berangkat" : "Belum absen"}</Badge>
              </div>
              <div className="mt-1 text-xl font-bold text-slate-900">{stateText}</div>
              <div className="mt-0.5 text-sm text-slate-500">{stateHint}</div>
            </div>
          </div>
          <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:items-end">
            <a className="btn-primary w-full sm:w-auto" href={state === "done" ? "#/my-history" : "#/attend"}>
              {state === "none" ? "Absen Berangkat Sekarang" : state === "in" ? "Absen Pulang" : "Lihat Riwayat"}
            </a>
            <div className="text-xs text-slate-500">
              Shift {today?.shift_name ?? "-"} · {today?.shift_start ?? "-"}–{today?.shift_end ?? "-"}
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <div className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 ${hasIn ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-slate-50"}`}>
            <span className={`flex h-6 w-6 flex-none items-center justify-center rounded-full text-xs font-bold ${hasIn ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-500"}`}>{hasIn ? "✓" : "1"}</span>
            <div className="min-w-0">
              <div className="text-xs text-slate-500">Absen berangkat</div>
              <div className="truncate text-sm font-semibold text-slate-800">{today?.in_time ?? "Belum"}</div>
            </div>
          </div>
          <div className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 ${hasOut ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-slate-50"}`}>
            <span className={`flex h-6 w-6 flex-none items-center justify-center rounded-full text-xs font-bold ${hasOut ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-500"}`}>{hasOut ? "✓" : "2"}</span>
            <div className="min-w-0">
              <div className="text-xs text-slate-500">Absen pulang</div>
              <div className="truncate text-sm font-semibold text-slate-800">{today?.out_time ?? "Belum"}</div>
            </div>
          </div>
        </div>
        <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
          <b className="text-slate-700">Cara absen:</b> pilih tombol Berangkat/Pulang → tersenyum ke kamera → selesai.
        </div>
      </Card>

      <div className="mb-2 mt-5 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-700">Ringkasan bulan ini</h2>
        <a href="#/my-history" className="link text-xs">Lihat riwayat</a>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Hadir Bulan Ini" value={monthly.present_days ?? 0} hint="hari tercatat" tone="success" />
        <StatCard label="Terlambat" value={monthly.late_days ?? 0} hint="hari" tone={(monthly.late_days ?? 0) > 0 ? "warning" : "default"} />
        <StatCard label="Jam Kerja" value={fmtDuration(monthly.work_minutes)} hint={`${fmtDuration(monthly.overtime_minutes)} lembur`} />
        <StatCard label="Sisa Cuti" value={`${leave.remaining ?? 0} hari`} hint={`kuota ${leave.quota ?? 0} hari`} tone="info" />
      </div>

      <h2 className="mb-2 mt-5 text-sm font-semibold text-slate-700">Aktivitas &amp; pengingat</h2>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="card-pad flex flex-col">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.9"><path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2c0 .5-.2 1-.6 1.4L4 17h5m6 0a3 3 0 11-6 0" /></svg>
              </span>
              <h3 className="font-semibold text-slate-900">Notifikasi</h3>
              {unread > 0 && <Badge className="bg-brand-100 text-brand-700">{unread} baru</Badge>}
            </div>
            {unread > 0 && <button className="link text-xs" onClick={markNotifsRead}>Tandai dibaca</button>}
          </div>
          {notifs.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">Belum ada notifikasi.</p>
          ) : (
            <div className="mt-2 max-h-60 flex-1 space-y-1 overflow-y-auto pr-1">
              {notifs.map((n) => (
                <a key={n.id} href={n.link ?? "#/"} className={`block rounded-lg px-2.5 py-2 hover:bg-slate-50 ${n.is_read ? "" : "bg-brand-50/60"}`}>
                  <div className="flex items-start gap-2">
                    <span className={`mt-1.5 h-1.5 w-1.5 flex-none rounded-full ${n.is_read ? "bg-slate-300" : "bg-brand-500"}`} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-800">{n.title}</div>
                      {n.body && <div className="mt-0.5 line-clamp-1 text-xs text-slate-500">{n.body}</div>}
                      <div className="mt-0.5 text-[11px] text-slate-400">{fmtTime(n.created_at)} · {fmtDate(n.created_at)}</div>
                    </div>
                  </div>
                </a>
              ))}
            </div>
          )}
        </Card>

        <Card className="card-pad flex flex-col">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.9"><path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
            </span>
            <h3 className="font-semibold text-slate-900">Pengajuan aktif</h3>
          </div>
          <p className="mt-1 text-xs text-slate-500">Pantau status pengajuan Anda.</p>
          <div className="mt-3 flex-1 space-y-2 text-sm">
            <a href="#/my-leave" className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 hover:bg-slate-100">
              <span className="text-slate-600">Izin / Cuti</span>
              <span className={pending.leaves ? "font-semibold text-amber-600" : "text-slate-400"}>{pending.leaves ? `${pending.leaves} menunggu` : "Tidak ada"}</span>
            </a>
            <a href="#/my-leave" className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 hover:bg-slate-100">
              <span className="text-slate-600">Tugas Luar</span>
              <span className={pending.fields ? "font-semibold text-amber-600" : "text-slate-400"}>{pending.fields ? `${pending.fields} menunggu` : "Tidak ada"}</span>
            </a>
          </div>
          <div className="mt-3 flex gap-2">
            <a href="#/my-leave" className="btn-secondary flex-1 !py-1.5 !text-xs">Buka Pengajuan</a>
            <a href="#/my-history" className="btn-secondary flex-1 !py-1.5 !text-xs">Riwayat</a>
          </div>
        </Card>

        <Card className="card-pad">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.9"><path strokeLinecap="round" strokeLinejoin="round" d="M9.7 18h4.6M10 21h4M12 3a6 6 0 00-3.5 10.9c.5.4.8 1 .8 1.6h5.4c0-.6.3-1.2.8-1.6A6 6 0 0012 3z" /></svg>
            </span>
            <h3 className="font-semibold text-slate-900">Pengingat</h3>
          </div>
          <ul className="mt-2 space-y-2 text-sm text-slate-600">
            <li className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 flex-none rounded-full bg-emerald-500" /><span>Absen <b>berangkat</b> saat tiba dan <b>pulang</b> sebelum meninggalkan kantor.</span></li>
            <li className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 flex-none rounded-full bg-emerald-500" /><span>Wajah harus milik sendiri — titip absen terdeteksi dan dilaporkan.</span></li>
            <li className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 flex-none rounded-full bg-emerald-500" /><span>Rencana cuti/izin/tugas luar? Ajukan <b>sebelum</b> tanggalnya.</span></li>
            <li className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 flex-none rounded-full bg-emerald-500" /><span>Lupa absen? Gunakan <b>Koreksi Absen</b> di menu Pengajuan.</span></li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
