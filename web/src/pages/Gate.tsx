/** Gate/Security: pemeriksaan izin, cuti, dan tugas luar yang disetujui pada tanggal tertentu. */
import { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useToast } from "../lib/router";
import { useAuth } from "../lib/auth";
import { Avatar, Badge, Card, ConfirmButton, EmptyState, Field, PageHeader, Spinner, StatCard } from "../components/ui";
import { fmtDate, fmtDateTime, todayLocal } from "../lib/format";

type GateData = {
  date: string;
  leaves: {
    id: number; name: string; nip: string; department: string | null; photo_url: string | null;
    type: string; type_label: string; start_date: string; end_date: string; reason: string;
  }[];
  pending: {
    id: number; employee_id: number; name: string; nip: string; department: string | null; photo_url: string | null;
    type_label: string; status: string; half_day: boolean; half_day_period: string | null;
    start_date: string; end_date: string; reason: string;
  }[];
  field_assignments: { id: number; name: string; nip: string; photo_url: string | null; label: string; location_name: string | null; start_at: string; end_at: string }[];
};

export function GatePage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const [date, setDate] = useState(todayLocal());
  const [data, setData] = useState<GateData | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verified, setVerified] = useState<any>(null);
  const [verifyError, setVerifyError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<GateData>(`/api/gate/today?date=${date}`));
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setLoading(false); }
  }, [date]);

  useEffect(() => { load(); }, [load]);

  const decide = async (id: number, action: "approve" | "reject") => {
    try {
      await api(`/api/leaves/${id}/decide`, { method: "POST", body: { action } });
      toast(action === "approve" ? "Pengajuan disetujui dan diteruskan ke HRD." : "Pengajuan ditolak.", action === "approve" ? "success" : "info");
      load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const verifyPermit = async () => {
    const code = codeInput.trim();
    if (!code) return;
    setVerifying(true); setVerifyError(""); setVerified(null);
    try {
      const r = await api<{ permit: any }>(`/api/gate/verify?code=${encodeURIComponent(code)}`);
      setVerified(r.permit);
    } catch (e) { setVerifyError(errMsg(e)); }
    finally { setVerifying(false); }
  };

  const term = search.trim().toLowerCase();
  const leaves = (data?.leaves ?? []).filter((r) => !term || r.name.toLowerCase().includes(term) || r.nip.toLowerCase().includes(term));
  const pending = (data?.pending ?? []).filter((r) => !term || r.name.toLowerCase().includes(term) || r.nip.toLowerCase().includes(term));
  const fields = (data?.field_assignments ?? []).filter((r) => !term || r.name.toLowerCase().includes(term) || r.nip.toLowerCase().includes(term));
  const izin = leaves.filter((r) => r.type === "izin" || r.type === "sakit").length;
  const menunggu = pending.filter((r) => r.status === "pending_security").length;

  return (
    <div>
      <PageHeader
        title="Izin & Cuti Hari Ini"
        subtitle="Pemeriksaan gate/security: hanya menampilkan pengajuan yang sudah disetujui."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <input className="input !w-auto" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <button className="btn-secondary" onClick={load}>Muat Ulang</button>
            <button className="btn-primary" onClick={() => window.print()}>Cetak</button>
          </div>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <StatCard label="Izin / Sakit" value={izin} tone="info" hint="disetujui hari ini" />
        <StatCard label="Cuti" value={leaves.length - izin} tone="success" hint="disetujui hari ini" />
        <StatCard label="Menunggu Security" value={menunggu} tone={menunggu > 0 ? "warning" : "default"} />
        <StatCard label="Tugas Luar" value={fields.length} hint="aktif hari ini" />
      </div>

      <Card className="card-pad mb-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Pencarian"><input className="input" placeholder="Nama atau NIP..." value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
          <div className="flex items-end text-xs text-slate-500">Tanggal: <b className="ml-1 text-slate-700">{fmtDate(data?.date ?? date)}</b></div>
        </div>
      </Card>

      <Card className="card-pad mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Verifikasi Surat Digital">
            <input
              className="input"
              placeholder="Kode surat (mis. IZN/AKG/2026/000001)"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") verifyPermit(); }}
            />
          </Field>
          <button className="btn-primary" disabled={verifying || !codeInput.trim()} onClick={verifyPermit}>
            {verifying ? "Memeriksa..." : "Verifikasi"}
          </button>
        </div>
        {verifyError && <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{verifyError}</div>}
        {verified && (
          <div className={`mt-3 rounded-xl border p-3 ${verified.valid ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
            <div className="flex items-start gap-3">
              <Avatar name={verified.name} src={verified.photo_url} size={44} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`font-bold ${verified.valid ? "text-emerald-800" : "text-red-800"}`}>
                    {verified.valid ? "SURAT VALID" : "SURAT TIDAK BERLAKU"}
                  </span>
                  <Badge className="bg-white/70 text-slate-700">{verified.type_label}</Badge>
                </div>
                <div className="text-sm font-medium text-slate-800">{verified.name} · <span className="font-mono">{verified.nip}</span></div>
                <div className="text-xs text-slate-600">{fmtDate(verified.valid_from)} – {fmtDate(verified.valid_to)} · {verified.department ?? "-"}</div>
                <div className="text-xs text-slate-600">{verified.reason}</div>
              </div>
            </div>
          </div>
        )}
      </Card>

      {loading ? <Card className="card-pad"><Spinner label="Memuat data izin..." /></Card> : (
        <div className="space-y-4">
          {pending.length > 0 && (
            <Card className="overflow-hidden">
              <div className="border-b border-slate-100 px-4 py-3 font-semibold text-slate-800">Menunggu Persetujuan</div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[880px]">
                  <thead className="border-b border-slate-100 bg-slate-50/60">
                    <tr><th className="th">Karyawan</th><th className="th">Jenis</th><th className="th">Periode</th><th className="th">Status</th><th className="th">Alasan</th><th className="th text-right">Aksi</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pending.map((r) => (
                      <tr key={r.id}>
                        <td className="td">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={r.name} src={r.photo_url} size={36} />
                            <div>
                              <div className="font-medium text-slate-800">{r.name}</div>
                              <div className="font-mono text-xs text-slate-400">{r.nip}{r.department ? ` · ${r.department}` : ""}</div>
                            </div>
                          </div>
                        </td>
                        <td className="td">
                          <Badge className="bg-brand-100 text-brand-700">{r.type_label}</Badge>
                          {r.half_day && <div className="mt-1 text-[11px] text-slate-500">Setengah hari ({r.half_day_period === "pm" ? "siang" : "pagi"})</div>}
                        </td>
                        <td className="td text-xs whitespace-nowrap">{fmtDate(r.start_date)} – {fmtDate(r.end_date)}</td>
                        <td className="td">
                          <Badge className={r.status === "pending_security" ? "bg-indigo-100 text-indigo-700" : "bg-sky-100 text-sky-700"}>
                            {r.status === "pending_security" ? "Menunggu Security" : "Menunggu HRD"}
                          </Badge>
                        </td>
                        <td className="td max-w-[280px] text-sm text-slate-600">{r.reason}</td>
                        <td className="td text-right whitespace-nowrap">
                          {r.status === "pending_security" && r.employee_id !== user?.employee_id ? (
                            <div className="flex justify-end gap-1.5">
                              <ConfirmButton className="btn-secondary !px-2.5 !py-1 text-xs" message="setujui izin ini?" onConfirm={() => decide(r.id, "approve")}>Setujui</ConfirmButton>
                              <ConfirmButton className="btn-danger !px-2.5 !py-1 text-xs" message="tolak izin ini?" onConfirm={() => decide(r.id, "reject")}>Tolak</ConfirmButton>
                            </div>
                          ) : <span className="text-xs text-slate-400">{r.employee_id === user?.employee_id ? "Pengajuan Anda" : "—"}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="border-b border-slate-100 px-4 py-3 font-semibold text-slate-800">Izin / Cuti Disetujui</div>
            <div className="overflow-x-auto">
              {leaves.length === 0 ? (
                <EmptyState title="Tidak ada izin/cuti" description="Tidak ada izin atau cuti disetujui pada tanggal ini." />
              ) : (
                <table className="w-full min-w-[820px]">
                  <thead className="border-b border-slate-100 bg-slate-50/60">
                    <tr>
                      <th className="th">Karyawan</th><th className="th">Jenis</th><th className="th">Periode</th>
                      <th className="th">Alasan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {leaves.map((r) => (
                      <tr key={r.id}>
                        <td className="td">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={r.name} src={r.photo_url} size={36} />
                            <div>
                              <div className="font-medium text-slate-800">{r.name}</div>
                              <div className="font-mono text-xs text-slate-400">{r.nip}{r.department ? ` · ${r.department}` : ""}</div>
                            </div>
                          </div>
                        </td>
                        <td className="td"><Badge className="bg-brand-100 text-brand-700">{r.type_label}</Badge></td>
                        <td className="td text-xs whitespace-nowrap">{fmtDate(r.start_date)} – {fmtDate(r.end_date)}</td>
                        <td className="td max-w-[320px] text-sm text-slate-600">{r.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="border-b border-slate-100 px-4 py-3 font-semibold text-slate-800">Tugas Luar Aktif</div>
            <div className="overflow-x-auto">
              {fields.length === 0 ? (
                <EmptyState title="Tidak ada tugas luar" description="Tidak ada penugasan luar pada tanggal ini." />
              ) : (
                <table className="w-full min-w-[760px]">
                  <thead className="border-b border-slate-100 bg-slate-50/60">
                    <tr><th className="th">Karyawan</th><th className="th">Keperluan</th><th className="th">Lokasi</th><th className="th">Periode</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {fields.map((r) => (
                      <tr key={r.id}>
                        <td className="td">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={r.name} src={r.photo_url} size={36} />
                            <div>
                              <div className="font-medium text-slate-800">{r.name}</div>
                              <div className="font-mono text-xs text-slate-400">{r.nip}</div>
                            </div>
                          </div>
                        </td>
                        <td className="td">{r.label}</td>
                        <td className="td text-sm">{r.location_name ?? "-"}</td>
                        <td className="td text-xs whitespace-nowrap">{fmtDateTime(r.start_at)} – {fmtDateTime(r.end_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
