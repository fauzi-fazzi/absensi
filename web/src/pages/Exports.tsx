/** Export Saya: daftar job export laporan asinkron (FR-DSH-07). */
import { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useToast } from "../lib/router";
import { Badge, Card, EmptyState, PageHeader, Spinner } from "../components/ui";
import { downloadBlob, fmtDateTime } from "../lib/format";

type ExportJob = {
  id: number; report_type: string; format: string; row_count: number; status: string;
  created_at: string; completed_at: string | null; error: string | null; download_url: string | null;
};

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  queued: { label: "Menunggu", cls: "bg-slate-100 text-slate-600" },
  processing: { label: "Diproses", cls: "bg-sky-100 text-sky-700" },
  done: { label: "Selesai", cls: "bg-emerald-100 text-emerald-700" },
  failed: { label: "Gagal", cls: "bg-red-100 text-red-700" },
};

const TYPE_LABEL: Record<string, string> = {
  daily: "Harian", monthly: "Bulanan", late: "Keterlambatan", overtime: "Lembur",
  absent: "Ketidakhadiran", payroll: "Siap-Payroll",
};

export function ExportsPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<ExportJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<{ items: ExportJob[] }>("/api/exports");
      setItems(data.items);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const download = async (job: ExportJob) => {
    setDownloading(job.id);
    try {
      const res = await api<Response>(`/api/exports/${job.id}/download`, { raw: true });
      const name = (job.download_url?.split("/").pop() ?? `export-${job.id}.${job.format}`).split("?")[0];
      downloadBlob(await res.blob(), name);
      toast("File berhasil diunduh.", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Export Saya"
        subtitle="Unduh hasil export laporan yang diproses di latar belakang."
        actions={<button className="btn-secondary" onClick={load}>Muat Ulang</button>}
      />

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat daftar export..." />
          ) : items.length === 0 ? (
            <EmptyState title="Belum ada export" description="Export besar dari halaman Laporan akan muncul di sini." />
          ) : (
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Jenis</th>
                  <th className="th">Format</th>
                  <th className="th">Baris</th>
                  <th className="th">Status</th>
                  <th className="th">Dibuat</th>
                  <th className="th">Selesai</th>
                  <th className="th text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((job) => {
                  const b = STATUS_BADGE[job.status] ?? { label: job.status, cls: "bg-slate-100 text-slate-600" };
                  return (
                    <tr key={job.id} className="hover:bg-slate-50/70">
                      <td className="td font-medium">{TYPE_LABEL[job.report_type] ?? job.report_type}</td>
                      <td className="td uppercase text-xs">{job.format}</td>
                      <td className="td">{job.row_count}</td>
                      <td className="td">
                        <Badge className={b.cls}>{b.label}</Badge>
                        {job.error && <div className="mt-1 max-w-[220px] truncate text-xs text-red-500" title={job.error}>{job.error}</div>}
                      </td>
                      <td className="td text-xs">{fmtDateTime(job.created_at)}</td>
                      <td className="td text-xs">{job.completed_at ? fmtDateTime(job.completed_at) : "-"}</td>
                      <td className="td text-right">
                        {job.status === "done" ? (
                          <button className="btn-secondary !px-2.5 !py-1 text-xs" disabled={downloading === job.id} onClick={() => download(job)}>
                            {downloading === job.id ? "..." : "Unduh"}
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </div>
  );
}
