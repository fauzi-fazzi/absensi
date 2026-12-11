/** HRD: daftar surat digital (izin/tidak berangkat) + verifikasi & pencabutan. */
import { useCallback, useEffect, useState } from "react";
import { api, downloadApiFile, errMsg } from "../lib/api";
import { useToast } from "../lib/router";
import { Avatar, Badge, Card, ConfirmButton, EmptyState, Field, PageHeader, Spinner, StatCard } from "../components/ui";
import { fmtDate, fmtDateTime } from "../lib/format";

type PermitRow = {
  code: string; verify_token: string; request_type: string; type_label: string;
  employee_name: string; nip: string; department_name: string | null; photo_url: string | null;
  valid_from: string; valid_to: string; status: string; valid: boolean; validity_reason: string;
  issued_at: string; request_reason: string | null;
};

const TYPE_OPTIONS = [
  { value: "izin", label: "Izin" },
  { value: "tidak_berangkat", label: "Tidak Berangkat" },
  { value: "cuti", label: "Cuti" },
  { value: "sakit", label: "Sakit" },
];

export function PermitsPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<PermitRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set("search", search);
      if (status) qs.set("status", status);
      if (type) qs.set("type", type);
      const data = await api<{ items: PermitRow[] }>(`/api/permits?${qs.toString()}`);
      setItems(data.items);
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setLoading(false); }
  }, [search, status, type]);

  useEffect(() => {
    const t = setTimeout(() => load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  const revoke = async (code: string) => {
    try {
      await api(`/api/permits/${encodeURIComponent(code)}/revoke`, { body: { reason: "Dicabut oleh HRD" } });
      toast(`Surat ${code} dicabut.`, "success");
      load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const active = items.filter((i) => i.status === "active" && i.valid).length;
  const pendingValidity = items.filter((i) => i.status === "active" && !i.valid).length;
  const revoked = items.filter((i) => i.status === "revoked").length;

  return (
    <div>
      <PageHeader
        title="Surat Digital"
        subtitle="Daftar surat izin/tidak berangkat yang diterbitkan. Verifikasi di gate atau cabut bila perlu."
        actions={<a className="btn-secondary" href="#/leaves">Ke Persetujuan</a>}
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <StatCard label="Berlaku Hari Ini" value={active} tone="success" />
        <StatCard label="Belum/Kedaluwarsa" value={pendingValidity} tone="warning" />
        <StatCard label="Dicabut" value={revoked} tone="danger" />
      </div>

      <Card className="card-pad mb-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Cari"><input className="input" placeholder="Nama, NIP, atau kode surat..." value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
          <Field label="Jenis">
            <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">Semua jenis</option>
              {TYPE_OPTIONS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Semua status</option>
              <option value="active">Aktif</option>
              <option value="revoked">Dicabut</option>
              <option value="expired">Kedaluwarsa</option>
            </select>
          </Field>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? <Spinner label="Memuat surat digital..." /> : items.length === 0 ? (
            <EmptyState title="Belum ada surat digital" description="Surat akan muncul setelah pengajuan disetujui final." />
          ) : (
            <table className="w-full min-w-[1000px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Kode</th>
                  <th className="th">Karyawan</th>
                  <th className="th">Jenis</th>
                  <th className="th">Berlaku</th>
                  <th className="th">Status</th>
                  <th className="th">Diterbitkan</th>
                  <th className="th text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((p) => (
                  <tr key={p.code}>
                    <td className="td font-mono text-xs">{p.code}</td>
                    <td className="td">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={p.employee_name} src={p.photo_url} size={32} />
                        <div>
                          <div className="font-medium text-slate-800">{p.employee_name}</div>
                          <div className="font-mono text-xs text-slate-400">{p.nip}{p.department_name ? ` · ${p.department_name}` : ""}</div>
                        </div>
                      </div>
                    </td>
                    <td className="td text-sm">{p.type_label}</td>
                    <td className="td text-xs whitespace-nowrap">{fmtDate(p.valid_from)} – {fmtDate(p.valid_to)}</td>
                    <td className="td">
                      {p.status === "revoked" ? <Badge className="bg-red-100 text-red-700">Dicabut</Badge>
                        : p.valid ? <Badge className="bg-emerald-100 text-emerald-700">Berlaku</Badge>
                          : <Badge className="bg-amber-100 text-amber-700">{p.validity_reason}</Badge>}
                    </td>
                    <td className="td text-xs text-slate-500">{fmtDateTime(p.issued_at)}</td>
                    <td className="td text-right whitespace-nowrap">
                      <div className="flex justify-end gap-1.5">
                        <a className="btn-secondary !px-2.5 !py-1 text-xs" href={`#/verify/${encodeURIComponent(p.verify_token)}`} target="_blank" rel="noopener noreferrer">Lihat</a>
                        <button
                          className="btn-secondary !px-2.5 !py-1 text-xs"
                          onClick={() => downloadApiFile(`/api/permits/${encodeURIComponent(p.code)}/letter.pdf`, `surat-${p.code.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`)}
                        >
                          Surat PDF
                        </button>
                        {p.status === "active" && (
                          <ConfirmButton className="btn-danger !px-2.5 !py-1 text-xs" message={`cabut surat ${p.code}?`} onConfirm={() => revoke(p.code)}>Cabut</ConfirmButton>
                        )}
                      </div>
                    </td>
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
