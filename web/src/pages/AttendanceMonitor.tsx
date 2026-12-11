/** Monitoring absensi: rekap harian & log absensi (FR-DSH-04). */
import { useCallback, useEffect, useState } from "react";
import { api, errMsg, type AttendanceLog, type DailyRow } from "../lib/api";
import { useToast } from "../lib/router";
import {
  Card, ConfirmButton, EmptyState, Field, PageHeader, Pagination, ScorePill, SourceBadge, Spinner, StatCard, StatusBadge, Tabs,
} from "../components/ui";
import { downloadBlob, fmtDateTime, fmtDuration, todayLocal } from "../lib/format";
import { useAuth } from "../lib/auth";

type Department = { id: number; name: string };
type LocationOption = { id: number; name: string; code: string };

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function AttendanceMonitorPage() {
  const [tab, setTab] = useState("rekap");

  return (
    <div>
      <PageHeader title="Monitoring Absensi" subtitle="Rekap harian dan log absensi seluruh karyawan." />
      <div className="mb-4">
        <Tabs
          tabs={[{ key: "rekap", label: "Rekap Harian" }, { key: "logs", label: "Log Absensi" }]}
          active={tab}
          onChange={setTab}
        />
      </div>
      {tab === "rekap" ? <RecapTab /> : <LogsTab />}
    </div>
  );
}

/* ------------------------------ Rekap harian ------------------------------ */

function RecapTab() {
  const { toast } = useToast();
  const [date, setDate] = useState(todayLocal());
  const [departmentId, setDepartmentId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [departments, setDepartments] = useState<Department[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [items, setItems] = useState<DailyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    api<{ items: Department[] }>("/api/departments").then((d) => setDepartments(d.items)).catch(() => {});
    api<{ items: LocationOption[] }>("/api/locations").then((d) => setLocations(d.items)).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ date });
      if (departmentId) qs.set("department_id", departmentId);
      if (locationId) qs.set("location_id", locationId);
      const data = await api<{ date: string; items: DailyRow[] }>(`/api/attendance/rekap?${qs.toString()}`);
      setItems(data.items);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [date, departmentId, locationId]);

  useEffect(() => { load(); }, [load]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const qs = new URLSearchParams({ format: "csv", date });
      if (departmentId) qs.set("department_id", departmentId);
      if (locationId) qs.set("location_id", locationId);
      const res = await api<Response>(`/api/reports/daily/export?${qs.toString()}`, { raw: true });
      downloadBlob(await res.blob(), `rekap-harian-${date}.csv`, "text/csv");
      toast("CSV berhasil diunduh.", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setExporting(false);
    }
  };

  const hadir = items.filter((r) => r.in_time != null).length;
  const terlambat = items.filter((r) => r.late_minutes > 0).length;
  const alpa = items.filter((r) => r.status === "absent").length;
  const izin = items.filter((r) => r.status === "leave").length;

  return (
    <div className="space-y-4">
      <Card className="card-pad">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Tanggal"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Departemen">
            <select className="input" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">Semua departemen</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label="Lokasi">
            <select className="input" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              <option value="">Semua lokasi</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
          <div className="flex items-end">
            <button className="btn-secondary w-full" onClick={exportCsv} disabled={exporting}>
              {exporting ? "Mengekspor..." : "Export CSV"}
            </button>
          </div>
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Hadir" value={hadir} tone="success" hint={`dari ${items.length} karyawan`} />
        <StatCard label="Terlambat" value={terlambat} tone="warning" />
        <StatCard label="Alpa" value={alpa} tone="danger" />
        <StatCard label="Izin/Cuti" value={izin} tone="info" />
      </div>

      {error && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat rekap harian..." />
          ) : items.length === 0 ? (
            <EmptyState title="Tidak ada data" description="Tidak ada karyawan pada filter ini." />
          ) : (
            <table className="w-full min-w-[1000px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">NIP</th>
                  <th className="th">Nama</th>
                  <th className="th">Departemen</th>
                  <th className="th">Shift</th>
                  <th className="th">Masuk</th>
                  <th className="th">Pulang</th>
                  <th className="th">Terlambat</th>
                  <th className="th">Lembur</th>
                  <th className="th">Jam Kerja</th>
                  <th className="th">Status</th>
                  <th className="th">Lokasi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((r) => (
                  <tr key={r.employee_id} className="hover:bg-slate-50/70">
                    <td className="td font-mono text-xs">{r.nip}</td>
                    <td className="td font-medium">{r.name}</td>
                    <td className="td">{r.department ?? "-"}</td>
                    <td className="td text-xs">{r.shift_name}</td>
                    <td className="td">{r.in_time ?? "-"}</td>
                    <td className="td">{r.out_time ?? "-"}</td>
                    <td className={`td ${r.late_minutes > 0 ? "font-medium text-amber-600" : ""}`}>{fmtDuration(r.late_minutes)}</td>
                    <td className="td">{fmtDuration(r.overtime_minutes)}</td>
                    <td className="td">{fmtDuration(r.work_minutes)}</td>
                    <td className="td"><StatusBadge status={r.status} /></td>
                    <td className="td text-xs text-slate-500">{r.location ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </div>
  );
}

/* -------------------------------- Log absensi ------------------------------ */

function LogsTab() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [from, setFrom] = useState(daysAgo(7));
  const [to, setTo] = useState(todayLocal());
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [limit] = useState(25);
  const [items, setItems] = useState<AttendanceLog[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [demoReset, setDemoReset] = useState(false);
  const canDelete = user?.role === "superadmin" && demoReset;

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      if (status) qs.set("status", status);
      if (source) qs.set("source", source);
      if (search) qs.set("search", search);
      const data = await api<{ items: AttendanceLog[]; total: number; demo_reset?: boolean }>(`/api/attendance/logs?${qs.toString()}`);
      setItems(data.items);
      setTotal(data.total);
      setDemoReset(!!data.demo_reset);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [page, limit, from, to, status, source, search]);

  useEffect(() => { load(); }, [load]);

  const remove = async (log: AttendanceLog) => {
    try {
      await api(`/api/attendance/logs/${log.id}`, { method: "DELETE" });
      toast(`Log ${log.type === "in" ? "masuk" : "pulang"} ${log.employee_name ?? ""} dihapus (mode demo).`, "success");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  return (
    <div className="space-y-4">
      <Card className="card-pad">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Dari"><input className="input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></Field>
          <Field label="Sampai"><input className="input" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></Field>
          <Field label="Status">
            <select className="input" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">Semua status</option>
              <option value="on_time">Tepat Waktu</option>
              <option value="late">Terlambat</option>
              <option value="early_leave">Pulang Cepat</option>
              <option value="overtime">Lembur</option>
              <option value="pending_review">Perlu Review</option>
            </select>
          </Field>
          <Field label="Sumber">
            <select className="input" value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }}>
              <option value="">Semua sumber</option>
              <option value="online">Online</option>
              <option value="offline">Offline</option>
              <option value="mobile">Mobile</option>
              <option value="override">Override</option>
            </select>
          </Field>
          <Field label="Cari">
            <input className="input" placeholder="Nama atau NIP..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </Field>
        </div>
      </Card>

      {canDelete && (
        <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <b>Mode demo:</b> tombol <b>Hapus</b> menghapus log absensi permanen (tercatat di audit log). Nonaktifkan lewat Pengaturan → “Hapus Presensi (mode uji)” setelah demo.
        </div>
      )}

      {error && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat log absensi..." />
          ) : items.length === 0 ? (
            <EmptyState title="Tidak ada log" description="Tidak ada absensi pada filter ini." />
          ) : (
            <table className={`w-full ${canDelete ? "min-w-[1130px]" : "min-w-[1050px]"}`}>
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Waktu</th>
                  <th className="th">Karyawan</th>
                  <th className="th">Tipe</th>
                  <th className="th">Status</th>
                  <th className="th">Match</th>
                  <th className="th">Liveness</th>
                  <th className="th">Sumber</th>
                  <th className="th">Lokasi</th>
                  <th className="th">Perangkat</th>
                  <th className="th">Catatan</th>
                  {canDelete && <th className="th">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="td whitespace-nowrap">{fmtDateTime(log.event_time)}</td>
                    <td className="td">
                      <div className="font-medium">{log.employee_name}</div>
                      <div className="font-mono text-xs text-slate-400">{log.nip}</div>
                    </td>
                    <td className="td">{log.type === "in" ? "Masuk" : "Pulang"}</td>
                    <td className="td"><StatusBadge status={log.status} /></td>
                    <td className="td"><ScorePill value={log.match_score} /></td>
                    <td className="td"><ScorePill value={log.liveness_score} /></td>
                    <td className="td"><SourceBadge source={log.source} /></td>
                    <td className="td text-xs">{log.location_name ?? "-"}</td>
                    <td className="td text-xs">{log.device_name ?? "-"}</td>
                    <td className="td max-w-[260px] truncate text-xs text-slate-500" title={log.notes ?? ""}>{log.notes ?? "-"}</td>
                    {canDelete && (
                      <td className="td">
                        <ConfirmButton
                          className="btn-secondary !px-2.5 !py-1 text-xs !text-red-600"
                          message={`hapus log ${log.type === "in" ? "masuk" : "pulang"} ${log.employee_name ?? ""}?`}
                          onConfirm={() => remove(log)}
                        >
                          Hapus
                        </ConfirmButton>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="px-3">
          <Pagination page={page} limit={limit} total={total} onPage={setPage} />
        </div>
      </Card>
    </div>
  );
}
