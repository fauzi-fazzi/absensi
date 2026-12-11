/** Portal privasi karyawan: consent, hak subjek data (US-E06/E09, NFR-SEC-05). */
import React, { useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useToast } from "../lib/router";
import { Card, ConfirmButton, EmptyState, Field, Modal, PageHeader, Spinner, Badge } from "../components/ui";
import { fmtDateTime, fmtDate } from "../lib/format";
import { useAuth } from "../lib/auth";

const REQUEST_STATUS: Record<string, string> = {
  pending: "bg-amber-100 text-amber-700", processing: "bg-sky-100 text-sky-700",
  done: "bg-emerald-100 text-emerald-700", rejected: "bg-red-100 text-red-700",
};
const REQUEST_TYPE: Record<string, string> = { delete: "Penghapusan data wajah", update: "Pembaruan data wajah", export: "Salinan data saya" };

export function MyPrivacyPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [profile, setProfile] = useState<any>(null);
  const [doc, setDoc] = useState<any>(null);
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [type, setType] = useState("export");
  const [note, setNote] = useState("");

  const load = () => {
    setLoading(true);
    Promise.allSettled([
      api<any>("/api/me/profile"),
      api<any>("/api/enrollment/consent-document"),
      api<any>("/api/privacy/requests"),
    ]).then(([p, d, r]) => {
      if (p.status === "fulfilled") setProfile(p.value);
      if (d.status === "fulfilled") setDoc(d.value.document);
      if (r.status === "fulfilled") setRequests(r.value.items);
      if (p.status === "rejected") toast(errMsg(p.reason), "error");
    }).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const revoke = async () => {
    try {
      await api("/api/enrollment/consent/revoke", { body: { employee_id: user?.employee_id } });
      toast("Consent dicabut. Template wajah dinonaktifkan.", "success");
      load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const submitRequest = async () => {
    try {
      await api("/api/privacy/requests", { body: { type, note } });
      toast("Permintaan dikirim ke HRD", "success");
      setOpen(false); setNote(""); load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  if (loading) return <Spinner />;

  const consent = profile?.consent;
  return (
    <div>
      <PageHeader title="Privasi & Data Wajah" subtitle="Transparansi penggunaan data biometrik Anda sesuai UU PDP No. 27/2022" />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="card-pad lg:col-span-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-slate-900">{doc?.title}</h3>
              <p className="text-xs text-slate-500">Versi dokumen {doc?.version} · diperbarui {fmtDate(doc?.updated_at)}</p>
            </div>
            <Badge className={consent ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}>
              {consent ? "Consent Aktif" : "Belum Ada Consent"}
            </Badge>
          </div>
          <ul className="mt-4 space-y-2 text-sm text-slate-600">
            {doc?.summary?.map((s: string, i: number) => (
              <li key={i} className="flex gap-2"><span className="mt-0.5 text-brand-500">•</span><span>{s}</span></li>
            ))}
          </ul>
          <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
            <div><b>Retensi:</b> {doc?.retention}</div>
            <div className="mt-1"><b>Kontak:</b> {doc?.contact}</div>
          </div>
          {consent ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <div className="text-sm text-slate-600">
                Disetujui pada <b>{fmtDateTime(consent.approved_at)}</b> (versi {consent.version})
              </div>
              <ConfirmButton className="btn-danger" onConfirm={revoke} message="cabut consent & nonaktifkan wajah?">
                Cabut Consent & Nonaktifkan Wajah
              </ConfirmButton>
            </div>
          ) : (
            <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              Anda belum memberikan persetujuan biometrik. Untuk dapat absen dengan wajah, lakukan enrollment di halaman{" "}
              <a className="font-semibold underline" href="#/attend">Absen Saya</a>. HRD juga dapat menyediakan alternatif absensi bila Anda memilih tidak menggunakan wajah.
            </div>
          )}
        </Card>

        <div className="space-y-4">
          <Card className="card-pad">
            <h3 className="font-semibold text-slate-900">Hak Subjek Data</h3>
            <p className="mt-1 text-sm text-slate-500">Ajukan akses salinan, pembaruan, atau penghapusan data wajah Anda. HRD akan memproses sesuai kebijakan.</p>
            <button className="btn-primary mt-3 w-full" onClick={() => setOpen(true)}>Ajukan Permintaan</button>
          </Card>

          <Card className="card-pad">
            <h3 className="mb-2 font-semibold text-slate-900">Riwayat Permintaan</h3>
            {!requests.length ? <EmptyState title="Belum ada permintaan" /> : (
              <div className="space-y-2.5">
                {requests.map((r) => (
                  <div key={r.id} className="rounded-lg border border-slate-100 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-700">{REQUEST_TYPE[r.type] ?? r.type}</span>
                      <span className={`badge ${REQUEST_STATUS[r.status]}`}>{r.status}</span>
                    </div>
                    {r.note && <div className="mt-1 text-xs text-slate-500">{r.note}</div>}
                    <div className="mt-1 text-[11px] text-slate-400">{fmtDateTime(r.created_at)}{r.processed_at ? ` · diproses ${fmtDateTime(r.processed_at)}` : ""}</div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Ajukan Permintaan Data" footer={
        <>
          <button className="btn-secondary" onClick={() => setOpen(false)}>Batal</button>
          <button className="btn-primary" onClick={submitRequest}>Kirim Permintaan</button>
        </>
      }>
        <div className="space-y-4">
          <Field label="Jenis Permintaan">
            <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="export">Salinan data saya (akses)</option>
              <option value="update">Pembaruan / enrollment ulang data wajah</option>
              <option value="delete">Penghapusan data wajah</option>
            </select>
          </Field>
          <Field label="Catatan (opsional)">
            <textarea rows={3} className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Jelaskan kebutuhan Anda" />
          </Field>
          {type === "delete" && (
            <div className="rounded-lg bg-red-50 p-3 text-xs text-red-700">
              Penghapusan akan menonaktifkan absensi wajah Anda. HRD akan menawarkan alternatif absensi sesuai kebijakan perusahaan.
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
