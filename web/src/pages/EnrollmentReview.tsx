/** Review Super Admin untuk enrollment yang ditahan karena indikasi duplikat (FR-ENR-06).
 *  Menampilkan perbandingan visual: wajah baru yang diambil vs kandidat karyawan mirip. */
import React, { useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useToast } from "../lib/router";
import { Avatar, Badge, Card, EmptyState, Field, Modal, PageHeader, Spinner } from "../components/ui";
import { fmtDateTime } from "../lib/format";

type ReviewItem = {
  employee_id: number;
  nip: string;
  name: string;
  photo_url: string | null;
  thumb_url: string | null;
  held_count: number;
  last_at: string;
  dup_score: number | null;
  candidate: { id: number; nip: string; name: string; score: number | null; face_url: string | null } | null;
};

function ScoreBar({ score }: { score: number | null }) {
  if (score == null) return <span className="text-xs text-slate-400">-</span>;
  const pct = Math.round(score * 100);
  const tone = score >= 0.94 ? "bg-red-500" : score >= 0.9 ? "bg-amber-500" : "bg-yellow-400";
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs font-semibold text-slate-700">{pct}%</span>
    </div>
  );
}

export function EnrollmentReviewPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState<ReviewItem | null>(null);
  const [decision, setDecision] = useState<"approve" | "reject">("approve");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => {
    setLoading(true);
    api<{ items: ReviewItem[] }>("/api/enrollment/review")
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
        title="Review Duplikat Wajah"
        subtitle="Khusus Super Admin: bandingkan wajah baru dengan kandidat karyawan yang mirip sebelum memutuskan."
      />
      {loading ? <Spinner /> : !items.length ? (
        <Card><EmptyState title="Tidak ada enrollment tertahan" description="Semua enrollment berjalan normal. Item akan muncul di sini jika sistem mendeteksi kemungkinan duplikat wajah." /></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Wajah Baru (Diambil)</th>
                  <th className="th">Karyawan</th>
                  <th className="th">Kandidat Mirip</th>
                  <th className="th">Skor Kemiripan</th>
                  <th className="th">Waktu</th>
                  <th className="th text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {items.map((it) => (
                  <tr key={it.employee_id}>
                    <td className="td">
                      {it.thumb_url
                        ? <img src={it.thumb_url} alt={`Wajah baru ${it.name}`} className="h-14 w-14 rounded-lg object-cover ring-2 ring-amber-200" />
                        : <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-slate-100 text-[10px] text-slate-400">Tanpa foto</div>}
                    </td>
                    <td className="td">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={it.name} src={it.photo_url} size={32} />
                        <div>
                          <div className="font-medium text-slate-800">{it.name}</div>
                          <div className="text-xs text-slate-500">{it.nip} · {it.held_count} template tertahan</div>
                        </div>
                      </div>
                    </td>
                    <td className="td">
                      {it.candidate ? (
                        <div className="flex items-center gap-2.5">
                          <Avatar name={it.candidate.name} src={it.candidate.face_url} size={32} />
                          <div>
                            <div className="font-medium text-slate-800">{it.candidate.name}</div>
                            <div className="text-xs text-slate-500">{it.candidate.nip}</div>
                          </div>
                        </div>
                      ) : <span className="text-xs text-slate-400">Tidak tercatat</span>}
                    </td>
                    <td className="td"><ScoreBar score={it.dup_score ?? it.candidate?.score ?? null} /></td>
                    <td className="td text-xs text-slate-500">{fmtDateTime(it.last_at)}</td>
                    <td className="td">
                      <div className="flex justify-end gap-2">
                        <a className="btn-secondary" href={`#/employees/${it.employee_id}`}>Detail</a>
                        <button className="btn-primary" onClick={() => { setTarget(it); setDecision("approve"); setComment(""); }}>Bandingkan & Review</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={!!target} onClose={() => setTarget(null)} title={`Perbandingan Wajah — ${target?.name ?? ""}`} wide footer={
        <>
          <button className="btn-secondary" onClick={() => setTarget(null)}>Batal</button>
          <button className={decision === "approve" ? "btn-primary" : "btn-danger"} onClick={submit} disabled={busy}>
            {busy ? "Memproses..." : decision === "approve" ? "Setujui & Aktifkan" : "Tolak Enrollment"}
          </button>
        </>
      }>
        {target && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4">
              <div className="rounded-xl border-2 border-amber-200 bg-amber-50/50 p-3 text-center">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-amber-700">Wajah Baru (Enrollment)</div>
                {target.thumb_url
                  ? <img src={target.thumb_url} alt="Wajah baru" className="mx-auto h-40 w-40 rounded-xl object-cover ring-2 ring-white shadow" />
                  : <div className="mx-auto flex h-40 w-40 items-center justify-center rounded-xl bg-white text-xs text-slate-400">Tanpa foto referensi</div>}
                <div className="mt-2 font-semibold text-slate-800">{target.name}</div>
                <div className="text-xs text-slate-500">{target.nip}</div>
              </div>
              <div className="rounded-xl border-2 border-slate-200 bg-slate-50/60 p-3 text-center">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Kandidat Mirip</div>
                {target.candidate?.face_url
                  ? <img src={target.candidate.face_url} alt="Kandidat" className="mx-auto h-40 w-40 rounded-xl object-cover ring-2 ring-white shadow" />
                  : <div className="mx-auto flex h-40 w-40 items-center justify-center rounded-xl bg-white text-xs text-slate-400">Kandidat belum memiliki foto referensi</div>}
                <div className="mt-2 font-semibold text-slate-800">{target.candidate?.name ?? "-"}</div>
                <div className="text-xs text-slate-500">{target.candidate?.nip ?? ""}</div>
              </div>
            </div>

            <div className="rounded-lg bg-slate-50 p-3">
              <div className="mb-2 flex items-center justify-between text-sm">
                <span className="font-medium text-slate-700">Skor kemiripan wajah</span>
                <span className="font-bold text-slate-900">{target.dup_score != null ? `${Math.round(target.dup_score * 100)}%` : "-"}</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className={`h-full ${(target.dup_score ?? 0) >= 0.94 ? "bg-red-500" : (target.dup_score ?? 0) >= 0.9 ? "bg-amber-500" : "bg-yellow-400"}`}
                  style={{ width: `${Math.round((target.dup_score ?? 0) * 100)}%` }}
                />
              </div>
              <div className="mt-2 text-xs text-slate-500">
                Ambang duplikat saat ini 94%. Skor di atas ambang berarti wajah baru sangat mirip dengan kandidat.
                Periksa apakah ini orang yang sama (satu karyawan terdaftar dua kali) atau kemiripan kebetulan.
              </div>
            </div>

            <Field label="Keputusan">
              <div className="flex gap-2">
                <button type="button" className={decision === "approve" ? "btn-primary" : "btn-secondary"} onClick={() => setDecision("approve")}>
                  Orang berbeda — aktifkan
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
              Keputusan tercatat di audit log beserta identitas Anda sebagai approver. Jika disetujui, template baru diaktifkan dan template lama dihapus permanen.
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
