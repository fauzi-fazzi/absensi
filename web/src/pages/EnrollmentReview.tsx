/** Review HRD untuk enrollment yang ditahan karena indikasi duplikat (FR-ENR-06). */
import React, { useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useToast } from "../lib/router";
import { Avatar, Badge, Card, EmptyState, Field, Modal, PageHeader, Spinner } from "../components/ui";
import { fmtDateTime } from "../lib/format";

export function EnrollmentReviewPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState<any>(null);
  const [decision, setDecision] = useState<"approve" | "reject">("approve");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => {
    setLoading(true);
    api<{ items: any[] }>("/api/enrollment/review")
      .then((d) => setItems(d.items))
      .catch((e) => toast(errMsg(e), "error"))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const submit = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await api(`/api/enrollment/review/${target.employee_id}`, { body: { decision, comment } });
      toast(decision === "approve" ? "Enrollment disetujui dan template diaktifkan" : "Enrollment baru ditolak", "success");
      setTarget(null); setComment(""); load();
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setBusy(false); }
  };

  return (
    <div>
      <PageHeader
        title="Review Enrollment (Indikasi Duplikat)"
        subtitle="Template baru yang mirip dengan karyawan lain ditahan otomatis. Periksa dan putuskan sebelum diaktifkan."
      />
      {loading ? <Spinner /> : !items.length ? (
        <Card><EmptyState title="Tidak ada enrollment tertahan" description="Semua enrollment berjalan normal. Item akan muncul di sini jika sistem mendeteksi kemungkinan duplikat wajah." /></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Karyawan</th>
                  <th className="th">NIP</th>
                  <th className="th text-center">Template Tertahan</th>
                  <th className="th">Terakhir Diambil</th>
                  <th className="th text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.employee_id} className="border-b border-slate-50 last:border-0">
                    <td className="td">
                      <div className="flex items-center gap-3">
                        <Avatar name={it.name} src={it.photo_url} size={34} />
                        <span className="font-medium">{it.name}</span>
                      </div>
                    </td>
                    <td className="td">{it.nip}</td>
                    <td className="td text-center"><Badge className="bg-amber-100 text-amber-700">{it.held_count}</Badge></td>
                    <td className="td">{fmtDateTime(it.last_at)}</td>
                    <td className="td">
                      <div className="flex justify-end gap-2">
                        <a className="btn-secondary" href={`#/employees/${it.employee_id}`}>Detail</a>
                        <button className="btn-primary" onClick={() => { setTarget(it); setDecision("approve"); setComment(""); }}>Review</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={!!target} onClose={() => setTarget(null)} title={`Review Enrollment — ${target?.name ?? ""}`} footer={
        <>
          <button className="btn-secondary" onClick={() => setTarget(null)}>Batal</button>
          <button className={decision === "approve" ? "btn-primary" : "btn-danger"} onClick={submit} disabled={busy}>
            {busy ? "Memproses..." : decision === "approve" ? "Setujui & Aktifkan" : "Tolak Enrollment"}
          </button>
        </>
      }>
        <div className="space-y-4">
          <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            Sistem mendeteksi <b>{target?.held_count}</b> template baru untuk {target?.name} yang menyerupai template karyawan lain.
            Pastikan ini bukan kasus satu orang terdaftar sebagai dua karyawan.
          </div>
          <Field label="Keputusan">
            <div className="flex gap-2">
              <button type="button" className={decision === "approve" ? "btn-primary" : "btn-secondary"} onClick={() => setDecision("approve")}>
                Data valid — aktifkan
              </button>
              <button type="button" className={decision === "reject" ? "btn-danger" : "btn-secondary"} onClick={() => setDecision("reject")}>
                Duplikat — tolak
              </button>
            </div>
          </Field>
          <Field label="Catatan (opsional)">
            <textarea rows={3} className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Contoh: sudah diverifikasi KTP, ini karyawan yang sama dengan data lama" />
          </Field>
          <div className="text-xs text-slate-500">
            Keputusan tercatat di audit log beserta identitas Anda sebagai approver.
          </div>
        </div>
      </Modal>
    </div>
  );
}
