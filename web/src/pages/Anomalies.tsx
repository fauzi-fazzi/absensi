/** Panel anomali absensi: perlu review, scan gagal, override, pelanggar berulang (FR-DSH-09). */
import { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import type { AttendanceLog } from "../lib/api";
import { Link, useToast } from "../lib/router";
import { Badge, Card, ConfirmButton, EmptyState, Field, PageHeader, ScorePill, SourceBadge, Spinner, StatCard, StatusBadge } from "../components/ui";
import { fmtDateTime, todayLocal } from "../lib/format";

const REASON_LABEL: Record<string, string> = {
  unknown_face: "Wajah tidak dikenal",
  liveness_failed: "Liveness gagal",
  liveness_active_incomplete: "Liveness aktif tidak lengkap",
  face_mismatch: "Wajah tidak cocok",
  other_employee_face: "Wajah milik karyawan lain",
  geofence: "Di luar geofence",
  duplicate: "Absen ganda",
  no_face: "Wajah tidak terdeteksi",
  too_many_failures: "Terkunci sementara",
  server_reverify_failed: "Verifikasi server gagal",
  inactive_employee: "Karyawan tidak aktif",
  not_enrolled: "Belum terdaftar",
  clock_ahead: "Jam perangkat menyimpang",
  clock_drift: "Jam perangkat menyimpang",
  offline_sync: "Sinkron offline",
  missing_embedding: "Data wajah tidak terkirim",
  gray_zone: "Zona abu-abu",
};

type AnomalyResponse = {
  range: { from: string; to: string };
  pending_review: (AttendanceLog & { notes?: string | null })[];
  failed_scans: { fail_reason: string | null; count: number; last_at: string }[];
  overrides: { id: number; employee_name: string; type: string; event_time: string; override_reason: string | null; actor: string | null }[];
  repeat_offenders: { employee_id: number; employee_name: string; failed: number }[];
};

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function AnomaliesPage() {
  const { toast } = useToast();
  const [from, setFrom] = useState(daysAgo(7));
  const [to, setTo] = useState(todayLocal());
  const [data, setData] = useState<AnomalyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await api<AnomalyResponse>(`/api/dashboard/anomalies?from=${from}&to=${to}`));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  const unlock = async (employeeId: number, name: string) => {
    try {
      const res = await api<{ reset: number }>("/api/admin/unlock-scan", { body: { employee_id: employeeId } });
      toast(`Kunci ${name} dibuka (${res.reset} percobaan direset).`, "success");
      load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const review = async (id: number, decision: "approve" | "reject") => {
    try {
      await api("/api/attendance/review", { body: { id, decision } });
      toast(decision === "approve" ? "Absensi disetujui dan status diperbarui." : "Absensi ditolak.", decision === "approve" ? "success" : "info");
      load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const failedTotal = (data?.failed_scans ?? []).reduce((a, r) => a + Number(r.count ?? 0), 0);

  return (
    <div>
      <PageHeader
        title="Anomali & Review"
        subtitle="Absensi yang perlu ditinjau, percobaan scan gagal, dan override manual."
        actions={<Link to="/scan-logs" className="btn-secondary">Lihat Log Scan</Link>}
      />

      <Card className="card-pad mb-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Dari"><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Sampai"><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <div className="flex items-end"><button className="btn-secondary w-full" onClick={load}>Terapkan</button></div>
        </div>
      </Card>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Perlu Review" value={data?.pending_review.length ?? 0} tone="warning" />
        <StatCard label="Scan Gagal" value={failedTotal} tone="danger" />
        <StatCard label="Override Manual" value={data?.overrides.length ?? 0} tone="info" />
        <StatCard label="Pelanggar Berulang" value={data?.repeat_offenders.length ?? 0} />
      </div>

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {loading ? (
        <Card className="card-pad"><Spinner label="Memuat anomali..." /></Card>
      ) : (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="border-b border-slate-100 px-4 py-3 font-semibold text-slate-800">Absensi Perlu Review</div>
            <div className="overflow-x-auto">
              {data && data.pending_review.length > 0 ? (
                <table className="w-full min-w-[1020px]">
                  <thead className="border-b border-slate-100 bg-slate-50/60">
                    <tr>
                      <th className="th">Waktu</th>
                      <th className="th">Karyawan</th>
                      <th className="th">Tipe</th>
                      <th className="th">Status</th>
                      <th className="th">Sumber</th>
                      <th className="th">Lokasi</th>
                      <th className="th">Catatan</th>
                      <th className="th">Skor</th>
                      <th className="th text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.pending_review.map((r) => (
                      <tr key={r.id}>
                        <td className="td whitespace-nowrap">{fmtDateTime(r.event_time)}</td>
                        <td className="td font-medium">{r.employee_name ?? "-"}</td>
                        <td className="td">{r.type === "in" ? "Masuk" : "Pulang"}</td>
                        <td className="td"><StatusBadge status={r.status} /></td>
                        <td className="td"><SourceBadge source={r.source} /></td>
                        <td className="td text-xs">
                          {r.lat != null && r.lng != null ? (
                            <a className="link" target="_blank" rel="noopener noreferrer"
                              href={`https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lng}#map=17/${r.lat}/${r.lng}`}>
                              {Number(r.lat).toFixed(5)}, {Number(r.lng).toFixed(5)}
                              {r.gps_accuracy != null ? ` (±${Math.round(r.gps_accuracy)} m)` : ""}
                            </a>
                          ) : (r.location_name ?? "-")}
                        </td>
                        <td className="td max-w-[320px] truncate text-xs text-slate-500" title={r.notes ?? ""}>{r.notes ?? "-"}</td>
                        <td className="td"><ScorePill value={r.match_score} /></td>
                        <td className="td text-right whitespace-nowrap">
                          <div className="flex justify-end gap-1.5">
                            {r.evidence_url && (
                              <a className="btn-secondary !px-2.5 !py-1 text-xs" href={r.evidence_url} target="_blank" rel="noopener noreferrer">Bukti</a>
                            )}
                            {r.status === "pending_review" ? (
                              <>
                                <ConfirmButton className="btn-secondary !px-2.5 !py-1 text-xs" message="setujui absensi ini?" onConfirm={() => review(r.id, "approve")}>Setujui</ConfirmButton>
                                <ConfirmButton className="btn-danger !px-2.5 !py-1 text-xs" message="tolak absensi ini? Status akan menjadi Alpa." onConfirm={() => review(r.id, "reject")}>Tolak</ConfirmButton>
                              </>
                            ) : <span className="text-xs text-slate-400">—</span>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <EmptyState title="Tidak ada absensi perlu review" description="Semua absensi pada periode ini bersih." />
              )}
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="overflow-hidden">
              <div className="border-b border-slate-100 px-4 py-3 font-semibold text-slate-800">Percobaan Gagal per Alasan</div>
              <div className="overflow-x-auto">
                {data && data.failed_scans.length > 0 ? (
                  <table className="w-full">
                    <thead className="border-b border-slate-100 bg-slate-50/60">
                      <tr>
                        <th className="th">Alasan</th>
                        <th className="th text-right">Jumlah</th>
                        <th className="th">Terakhir</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.failed_scans.map((r, i) => (
                        <tr key={i}>
                          <td className="td">{r.fail_reason ? (REASON_LABEL[r.fail_reason] ?? r.fail_reason) : "Tidak diketahui"}</td>
                          <td className="td text-right font-semibold text-red-600">{r.count}</td>
                          <td className="td text-xs">{fmtDateTime(r.last_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <EmptyState title="Tidak ada scan gagal" />
                )}
              </div>
            </Card>

            <Card className="overflow-hidden">
              <div className="border-b border-slate-100 px-4 py-3 font-semibold text-slate-800">Pelanggar Berulang</div>
              <div className="overflow-x-auto">
                {data && data.repeat_offenders.length > 0 ? (
                  <table className="w-full">
                    <thead className="border-b border-slate-100 bg-slate-50/60">
                      <tr>
                        <th className="th">Karyawan</th>
                        <th className="th text-right">Scan Gagal</th>
                        <th className="th text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.repeat_offenders.map((r) => (
                        <tr key={r.employee_id}>
                          <td className="td"><Link to={`/employees/${r.employee_id}`} className="link">{r.employee_name}</Link></td>
                          <td className="td text-right"><Badge className="bg-red-100 text-red-700">{r.failed}x</Badge></td>
                          <td className="td text-right">
                            <button className="btn-secondary !py-1 !text-xs" onClick={() => unlock(r.employee_id, r.employee_name)}>Buka Kunci</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <EmptyState title="Tidak ada pelanggar berulang" description="Tidak ada karyawan dengan 3+ scan gagal." />
                )}
              </div>
            </Card>
          </div>

          <Card className="overflow-hidden">
            <div className="border-b border-slate-100 px-4 py-3 font-semibold text-slate-800">Override Manual</div>
            <div className="overflow-x-auto">
              {data && data.overrides.length > 0 ? (
                <table className="w-full min-w-[760px]">
                  <thead className="border-b border-slate-100 bg-slate-50/60">
                    <tr>
                      <th className="th">Waktu</th>
                      <th className="th">Karyawan</th>
                      <th className="th">Tipe</th>
                      <th className="th">Alasan</th>
                      <th className="th">Oleh</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.overrides.map((r) => (
                      <tr key={r.id}>
                        <td className="td whitespace-nowrap">{fmtDateTime(r.event_time)}</td>
                        <td className="td font-medium">{r.employee_name}</td>
                        <td className="td">{r.type === "in" ? "Masuk" : "Pulang"}</td>
                        <td className="td max-w-[340px] text-xs text-slate-600">{r.override_reason ?? "-"}</td>
                        <td className="td text-xs">{r.actor ?? "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <EmptyState title="Tidak ada override" description="Tidak ada absensi override pada periode ini." />
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
