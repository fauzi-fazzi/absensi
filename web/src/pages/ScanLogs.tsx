/** Log percobaan scan kiosk/mobile (FR-DSH-08). */
import { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { Badge, Card, EmptyState, Field, PageHeader, Pagination, ScorePill, Spinner, StatCard } from "../components/ui";
import { fmtDateTime, todayLocal } from "../lib/format";

type ScanAttempt = {
  id: number; employee_id: number | null; employee_name: string | null; device_name: string | null;
  location_name: string | null; result: string; fail_reason: string | null;
  match_score: number | null; liveness_score: number | null; event_time: string;
  lat: number | null; lng: number | null; gps_accuracy: number | null;
};
type Device = { id: number; name: string };
type Summary = { total: number; rejected: number; gray: number };

export const FAIL_REASON_LABEL: Record<string, string> = {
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

const RESULT_BADGE: Record<string, { label: string; cls: string }> = {
  accepted: { label: "Diterima", cls: "bg-emerald-100 text-emerald-700" },
  rejected: { label: "Ditolak", cls: "bg-red-100 text-red-700" },
  gray_zone: { label: "Zona Abu-abu", cls: "bg-amber-100 text-amber-700" },
  locked: { label: "Terkunci", cls: "bg-slate-200 text-slate-700" },
  no_face: { label: "Tanpa Wajah", cls: "bg-slate-100 text-slate-600" },
};

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function ScanLogsPage() {
  const [result, setResult] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [from, setFrom] = useState(daysAgo(7));
  const [to, setTo] = useState(todayLocal());
  const [page, setPage] = useState(1);
  const [limit] = useState(25);

  const [items, setItems] = useState<ScanAttempt[]>([]);
  const [total, setTotal] = useState(0);
  const [devices, setDevices] = useState<Device[]>([]);
  const [summary, setSummary] = useState<Summary>({ total: 0, rejected: 0, gray: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ items: Device[] }>("/api/devices").then((d) => setDevices(d.items)).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (result) qs.set("result", result);
      if (deviceId) qs.set("device_id", deviceId);
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      const data = await api<{ items: ScanAttempt[]; total: number }>(`/api/attendance/scan-attempts?${qs.toString()}`);
      setItems(data.items);
      setTotal(data.total);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [page, limit, result, deviceId, from, to]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const base = new URLSearchParams({ page: "1", limit: "1" });
    if (deviceId) base.set("device_id", deviceId);
    if (from) base.set("from", from);
    if (to) base.set("to", to);
    const withResult = (r: string) => base.toString() + `&result=${r}`;
    Promise.all([
      api<{ total: number }>(`/api/attendance/scan-attempts?${base.toString()}`),
      api<{ total: number }>(`/api/attendance/scan-attempts?${withResult("rejected")}`),
      api<{ total: number }>(`/api/attendance/scan-attempts?${withResult("gray_zone")}`),
    ])
      .then(([all, rejected, gray]) => setSummary({ total: all.total, rejected: rejected.total, gray: gray.total }))
      .catch(() => {});
  }, [deviceId, from, to]);

  return (
    <div>
      <PageHeader title="Log Scan" subtitle="Riwayat percobaan scan wajah beserta alasan kegagalannya." />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <StatCard label="Total Percobaan" value={summary.total} />
        <StatCard label="Ditolak" value={summary.rejected} tone="danger" />
        <StatCard label="Zona Abu-abu" value={summary.gray} tone="warning" />
      </div>

      <Card className="card-pad mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Hasil">
            <select className="input" value={result} onChange={(e) => { setResult(e.target.value); setPage(1); }}>
              <option value="">Semua hasil</option>
              <option value="accepted">Diterima</option>
              <option value="rejected">Ditolak</option>
              <option value="gray_zone">Zona abu-abu</option>
              <option value="locked">Terkunci</option>
            </select>
          </Field>
          <Field label="Perangkat">
            <select className="input" value={deviceId} onChange={(e) => { setDeviceId(e.target.value); setPage(1); }}>
              <option value="">Semua perangkat</option>
              {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label="Dari"><input className="input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></Field>
          <Field label="Sampai"><input className="input" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></Field>
        </div>
      </Card>

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat log scan..." />
          ) : items.length === 0 ? (
            <EmptyState title="Tidak ada percobaan scan" description="Tidak ada data pada filter ini." />
          ) : (
            <table className="w-full min-w-[1000px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Waktu</th>
                  <th className="th">Karyawan</th>
                  <th className="th">Perangkat</th>
                  <th className="th">Hasil</th>
                  <th className="th">Alasan Gagal</th>
                  <th className="th">Match</th>
                  <th className="th">Liveness</th>
                  <th className="th">Lokasi</th>
                  <th className="th">Posisi Scan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((a) => {
                  const rb = RESULT_BADGE[a.result] ?? { label: a.result, cls: "bg-slate-100 text-slate-600" };
                  return (
                    <tr key={a.id} className="hover:bg-slate-50/70">
                      <td className="td whitespace-nowrap">{fmtDateTime(a.event_time)}</td>
                      <td className="td">{a.employee_name ?? "-"}</td>
                      <td className="td text-xs">{a.device_name ?? "-"}</td>
                      <td className="td"><Badge className={rb.cls}>{rb.label}</Badge></td>
                      <td className="td text-xs">
                        {a.fail_reason ? (FAIL_REASON_LABEL[a.fail_reason] ?? a.fail_reason) : "-"}
                      </td>
                      <td className="td"><ScorePill value={a.match_score} /></td>
                      <td className="td"><ScorePill value={a.liveness_score} /></td>
                      <td className="td text-xs text-slate-500">{a.location_name ?? "-"}</td>
                      <td className="td text-xs">
                        {a.lat != null && a.lng != null ? (
                          <a className="link" target="_blank" rel="noopener noreferrer"
                            href={`https://www.openstreetmap.org/?mlat=${a.lat}&mlon=${a.lng}#map=17/${a.lat}/${a.lng}`}>
                            Peta
                            {a.gps_accuracy != null ? ` (±${Math.round(a.gps_accuracy)} m)` : ""}
                          </a>
                        ) : "-"}
                      </td>
                    </tr>
                  );
                })}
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
