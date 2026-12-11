/** Laporan & export: harian, bulanan, keterlambatan, lembur, ketidakhadiran, siap-payroll (FR-DSH-06/07). */
import { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useToast } from "../lib/router";
import { can, useAuth } from "../lib/auth";
import {
  Badge, Card, EmptyState, Field, PageHeader, Pagination, Spinner, Tabs,
} from "../components/ui";
import { downloadBlob, fmtDate, monthLocal, todayLocal } from "../lib/format";

type Column = { header: string; key: string; width?: number; align?: "left" | "right" | "center" };
type ReportMeta = { key: string; title: string; subtitle: string; meta: string[]; columns: Column[]; filename: string };
type Department = { id: number; name: string };
type LocationOption = { id: number; name: string; code: string };

const TABS = [
  { key: "daily", label: "Harian" },
  { key: "monthly", label: "Bulanan" },
  { key: "late", label: "Keterlambatan" },
  { key: "overtime", label: "Lembur" },
  { key: "absent", label: "Ketidakhadiran" },
  { key: "payroll", label: "Siap-Payroll" },
];

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function ReportsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isHrd = can(user, "hrd");

  const [tab, setTab] = useState("daily");
  const [date, setDate] = useState(todayLocal());
  const [dateTo, setDateTo] = useState(todayLocal());
  const [month, setMonth] = useState(monthLocal());
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(todayLocal());
  const [payrollMonth, setPayrollMonth] = useState(monthLocal());
  const [payrollReason, setPayrollReason] = useState("");
  const [payrollLock, setPayrollLock] = useState<any>(null);
  const [lockBusy, setLockBusy] = useState(false);
  const [departmentId, setDepartmentId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [departments, setDepartments] = useState<Department[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);

  const [page, setPage] = useState(1);
  const [limit] = useState(50);
  const [report, setReport] = useState<ReportMeta | null>(null);
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState("");

  useEffect(() => {
    api<{ items: Department[] }>("/api/departments").then((d) => setDepartments(d.items)).catch(() => {});
    api<{ items: LocationOption[] }>("/api/locations").then((d) => setLocations(d.items)).catch(() => {});
  }, []);

  const buildParams = useCallback(() => {
    const p = new URLSearchParams();
    if (departmentId) p.set("department_id", departmentId);
    if (locationId) p.set("location_id", locationId);
    if (tab === "daily") { p.set("from", date); p.set("to", dateTo); }
    else if (tab === "monthly") p.set("month", month);
    else { p.set("from", from); p.set("to", to); }
    return p;
  }, [tab, date, dateTo, month, from, to, departmentId, locationId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const p = buildParams();
      p.set("page", String(page));
      p.set("limit", String(limit));
      const data = await api<{ report: ReportMeta; items: any[]; total: number }>(`/api/reports/${tab}?${p.toString()}`);
      setReport(data.report);
      setItems(data.items);
      setTotal(data.total);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [tab, page, limit, buildParams]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (tab !== "payroll") return;
    api<any>(`/api/payroll/locks/${payrollMonth}`).then(setPayrollLock).catch(() => setPayrollLock(null));
  }, [tab, payrollMonth]);

  const lockPayroll = async () => {
    if (payrollReason.trim().length < 5) { toast("Alasan minimal 5 karakter.", "error"); return; }
    setLockBusy(true);
    try {
      const data = await api<any>("/api/payroll/locks", { body: { month: payrollMonth, reason: payrollReason.trim() } });
      setPayrollLock(data);
      setPayrollReason("");
      toast(`Periode ${payrollMonth} dikunci.`, "success");
    } catch (err) { toast(errMsg(err), "error"); }
    finally { setLockBusy(false); }
  };

  const unlockPayroll = async () => {
    if (payrollReason.trim().length < 5) { toast("Alasan buka kunci minimal 5 karakter.", "error"); return; }
    setLockBusy(true);
    try {
      const data = await api<any>(`/api/payroll/locks/${payrollMonth}/unlock`, { method: "POST", body: { reason: payrollReason.trim() } });
      setPayrollLock(data);
      setPayrollReason("");
      toast(`Kunci periode ${payrollMonth} dibuka.`, "success");
    } catch (err) { toast(errMsg(err), "error"); }
    finally { setLockBusy(false); }
  };

  const switchTab = (k: string) => {
    setTab(k);
    setPage(1);
    setReport(null);
    setItems([]);
  };

  const doExport = async (format: "csv" | "xlsx" | "pdf") => {
    setExporting(format);
    try {
      const p = buildParams();
      p.set("format", format);
      const res = await api<Response>(`/api/reports/${tab}/export?${p.toString()}`, { raw: true });
      if (res.status === 202) {
        const data = await res.json();
        toast(data?.message ?? "Export besar diproses — cek Export Saya.", "info");
      } else {
        downloadBlob(await res.blob(), `${report?.filename ?? tab}.${format}`);
        toast("File berhasil diunduh.", "success");
      }
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setExporting("");
    }
  };

  const exportAll = async () => {
    setExporting("zip");
    try {
      const res = await api<Response>(`/api/reports/all/export?${buildParams().toString()}`, { raw: true });
      downloadBlob(await res.blob(), `faceattend-reports-${todayLocal()}.zip`, "application/zip");
      toast("ZIP berhasil diunduh.", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setExporting("");
    }
  };

  const isRange = tab !== "daily" && tab !== "monthly";

  return (
    <div>
      <PageHeader
        title="Laporan"
        subtitle="Buat, tinjau, dan ekspor laporan kehadiran."
        actions={isHrd ? (
          <button className="btn-secondary" onClick={exportAll} disabled={exporting === "zip"}>
            {exporting === "zip" ? "Menyiapkan..." : "Export Semua (ZIP)"}
          </button>
        ) : undefined}
      />

      <div className="mb-4">
        <Tabs tabs={TABS} active={tab} onChange={switchTab} />
      </div>

      <Card className="card-pad mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tab === "daily" && (
            <>
              <Field label="Dari Tanggal"><input className="input" type="date" value={date} onChange={(e) => { setDate(e.target.value); setPage(1); }} /></Field>
              <Field label="Sampai Tanggal"><input className="input" type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} /></Field>
            </>
          )}
          {tab === "monthly" && (
            <Field label="Bulan"><input className="input" type="month" value={month} onChange={(e) => { setMonth(e.target.value); setPage(1); }} /></Field>
          )}
          {isRange && (
            <>
              <Field label="Dari"><input className="input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></Field>
              <Field label="Sampai"><input className="input" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></Field>
            </>
          )}
          <Field label="Departemen">
            <select className="input" value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setPage(1); }}>
              <option value="">Semua departemen</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label="Lokasi">
            <select className="input" value={locationId} onChange={(e) => { setLocationId(e.target.value); setPage(1); }}>
              <option value="">Semua lokasi</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
        </div>
      </Card>

      {tab === "payroll" && isHrd && (
        <Card className="card-pad mb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-slate-900">Kunci Periode Payroll</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Setelah dikunci, absensi/override/izin pada periode ini tidak dapat diubah. Hanya Super Admin yang dapat membuka kunci.
              </p>
            </div>
            <Badge className={payrollLock?.locked ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"}>
              {payrollLock?.locked ? `Terkunci: ${payrollMonth}` : `Terbuka: ${payrollMonth}`}
            </Badge>
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Field label="Periode (bulan)">
              <input className="input !w-auto" type="month" value={payrollMonth} onChange={(e) => { setPayrollMonth(e.target.value); setPayrollReason(""); }} />
            </Field>
            <Field label={payrollLock?.locked ? "Alasan buka kunci" : "Alasan kunci"}>
              <input className="input" value={payrollReason} onChange={(e) => setPayrollReason(e.target.value)} placeholder="mis. tutup buku gaji bulan ini" />
            </Field>
            {!payrollLock?.locked ? (
              <button className="btn-primary !py-2 !text-xs" disabled={lockBusy} onClick={lockPayroll}>
                {lockBusy ? "Memproses..." : "Kunci Periode"}
              </button>
            ) : user?.role === "superadmin" ? (
              <button className="btn-danger !py-2 !text-xs" disabled={lockBusy} onClick={unlockPayroll}>
                {lockBusy ? "Memproses..." : "Buka Kunci"}
              </button>
            ) : (
              <span className="pb-2 text-xs text-slate-500">Buka kunci oleh Super Admin.</span>
            )}
          </div>

          {payrollLock?.locked && (
            <p className="mt-2 text-xs text-slate-500">
              Dikunci {payrollLock.locked_at ? fmtDate(payrollLock.locked_at) : "-"} · Alasan: {payrollLock.reason ?? "-"}
            </p>
          )}
        </Card>
      )}

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <div>
            <h2 className="font-semibold text-slate-800">{report?.title ?? "Laporan"}</h2>
            <p className="text-xs text-slate-500">{report?.subtitle}</p>
            {report?.meta && <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-400">{report.meta.map((m, i) => <span key={i}>{m}</span>)}</div>}
          </div>
          <div className="flex flex-wrap gap-2">
            {(["csv", "xlsx", "pdf"] as const).map((f) => (
              <button key={f} className="btn-secondary !px-2.5 !py-1 text-xs uppercase" disabled={!!exporting} onClick={() => doExport(f)}>
                {exporting === f ? "..." : f}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Menyusun laporan..." />
          ) : items.length === 0 ? (
            <EmptyState title="Tidak ada data" description="Tidak ada baris pada periode/filter ini." />
          ) : (
            <table className="w-full">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  {(report?.columns ?? []).map((c) => (
                    <th key={c.key} className={`th ${c.align === "right" ? "text-right" : c.align === "center" ? "text-center" : ""}`}>{c.header}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((row, i) => (
                  <tr key={i} className="hover:bg-slate-50/70">
                    {(report?.columns ?? []).map((c) => {
                      const v = row[c.key];
                      return (
                        <td key={c.key} className={`td ${c.align === "right" ? "text-right" : c.align === "center" ? "text-center" : ""}`}>
                          {v == null || v === "" ? "-" : String(v)}
                        </td>
                      );
                    })}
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
