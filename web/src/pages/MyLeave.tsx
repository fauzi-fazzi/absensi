/** Pengajuan izin/cuti/koreksi milik karyawan (FR-LVE-01). */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg, type LeaveRequest } from "../lib/api";
import { useToast } from "../lib/router";
import { Card, EmptyState, Field, Modal, PageHeader, Pagination, Spinner, StatCard, Tabs, ConfirmButton } from "../components/ui";
import { fmtDate, fmtDateTime, todayLocal } from "../lib/format";
import { useAuth } from "../lib/auth";

const STATUS_BADGE: Record<string, string> = {
  pending_l1: "bg-amber-100 text-amber-700", pending_hrd: "bg-sky-100 text-sky-700",
  approved: "bg-emerald-100 text-emerald-700", rejected: "bg-red-100 text-red-700", cancelled: "bg-slate-100 text-slate-500",
};
const STATUS_TEXT: Record<string, string> = {
  pending_l1: "Menunggu Atasan", pending_hrd: "Menunggu HRD",
  approved: "Disetujui", rejected: "Ditolak", cancelled: "Dibatalkan",
};

export function MyLeavePage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [items, setItems] = useState<LeaveRequest[]>([]);
  const [balance, setBalance] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("all");
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<any>(null);
  const [form, setForm] = useState({ type: "izin", start_date: todayLocal(), end_date: todayLocal(), reason: "", correction_type: "out", attachment: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [l, b] = await Promise.all([
        api<{ items: LeaveRequest[] }>(`/api/leaves?mine=1&limit=100`),
        user?.employee_id ? api<any>(`/api/leaves/balance/${user.employee_id}`) : Promise.resolve(null),
      ]);
      setItems(l.items);
      setBalance(b);
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setLoading(false); }
  }, [user?.employee_id]);

  useEffect(() => { load(); }, [load]);

  const filtered = tab === "all" ? items : items.filter((i) => i.status === tab);
  const pending = items.filter((i) => i.status === "pending_l1" || i.status === "pending_hrd").length;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body: any = {
        type: form.type, start_date: form.start_date, end_date: form.end_date, reason: form.reason,
      };
      if (form.type === "koreksi") {
        body.correction_type = form.correction_type;
        body.correction_time = `${form.start_date}T${form.correction_type === "in" ? "09:00:00" : "17:00:00"}`;
      }
      if (form.attachment) body.attachment = form.attachment;
      await api("/api/leaves", { body });
      toast("Pengajuan berhasil dikirim", "success");
      setOpen(false);
      setForm({ type: "izin", start_date: todayLocal(), end_date: todayLocal(), reason: "", correction_type: "out", attachment: "" });
      load();
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setBusy(false); }
  };

  const onFile = (file?: File) => {
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) { toast("Ukuran lampiran maksimal 3MB", "error"); return; }
    const reader = new FileReader();
    reader.onload = () => setForm((f) => ({ ...f, attachment: String(reader.result) }));
    reader.readAsDataURL(file);
  };

  const cancel = async (id: number) => {
    try { await api(`/api/leaves/${id}/cancel`, { body: {} }); toast("Pengajuan dibatalkan", "success"); load(); }
    catch (e) { toast(errMsg(e), "error"); }
  };

  return (
    <div>
      <PageHeader
        title="Pengajuan Saya"
        subtitle="Ajukan izin, cuti, sakit, atau koreksi absen"
        actions={<button className="btn-primary" onClick={() => setOpen(true)}>+ Pengajuan Baru</button>}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Menunggu" value={pending} hint="pengajuan aktif" tone={pending ? "warning" : "default"} />
        <StatCard label="Disetujui" value={items.filter((i) => i.status === "approved").length} tone="success" />
        <StatCard label="Sisa Cuti" value={`${balance?.remaining ?? 0} hari`} hint={balance ? `terpakai ${balance.used} dari ${balance.quota}` : ""} tone="info" />
        <StatCard label="Total Pengajuan" value={items.length} />
      </div>

      <div className="mt-4 flex items-center justify-between">
        <Tabs active={tab} onChange={setTab} tabs={[
          { key: "all", label: "Semua", count: items.length },
          { key: "pending_l1", label: "Menunggu Atasan" },
          { key: "pending_hrd", label: "Menunggu HRD" },
          { key: "approved", label: "Disetujui" },
          { key: "rejected", label: "Ditolak" },
        ]} />
      </div>

      <div className="mt-3">
        {loading ? <Spinner /> : !filtered.length ? (
          <Card><EmptyState title="Belum ada pengajuan" description="Pengajuan Anda akan tampil di sini beserta status persetujuannya." /></Card>
        ) : (
          <div className="space-y-3">
            {filtered.map((l) => (
              <Card key={l.id} className="card-pad">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-800">{l.type_label}</span>
                      <span className={`badge ${STATUS_BADGE[l.status]}`}>{STATUS_TEXT[l.status]}</span>
                    </div>
                    <div className="mt-1 text-sm text-slate-600">{fmtDate(l.start_date)} — {fmtDate(l.end_date)} · {l.duration_label}</div>
                    <div className="mt-1 max-w-2xl text-sm text-slate-500">{l.reason}</div>
                    <div className="mt-1 text-xs text-slate-400">Diajukan {fmtDateTime(l.created_at)}{l.decided_at ? ` · diputuskan ${fmtDateTime(l.decided_at)}` : ""}</div>
                  </div>
                  <div className="flex gap-2">
                    <button className="btn-secondary" onClick={() => api(`/api/leaves/${l.id}`).then(setDetail).catch((e) => toast(errMsg(e), "error"))}>Detail</button>
                    {(l.status === "pending_l1" || l.status === "pending_hrd") && (
                      <ConfirmButton className="btn-danger" onConfirm={() => cancel(l.id)} message="batalkan pengajuan?">Batalkan</ConfirmButton>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Pengajuan Baru" footer={
        <>
          <button className="btn-secondary" onClick={() => setOpen(false)}>Batal</button>
          <button className="btn-primary" form="leave-form" disabled={busy}>{busy ? "Mengirim..." : "Kirim Pengajuan"}</button>
        </>
      }>
        <form id="leave-form" onSubmit={submit} className="space-y-4">
          <Field label="Jenis Pengajuan">
            <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option value="izin">Izin (keperluan pribadi)</option>
              <option value="cuti">Cuti tahunan</option>
              <option value="sakit">Sakit</option>
              <option value="koreksi">Koreksi Absen (lupa check-in/out)</option>
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={form.type === "koreksi" ? "Tanggal Koreksi" : "Tanggal Mulai"}>
              <input type="date" required className="input" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
            </Field>
            {form.type !== "koreksi" && (
              <Field label="Tanggal Selesai">
                <input type="date" required className="input" value={form.end_date} min={form.start_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
              </Field>
            )}
          </div>
          {form.type === "koreksi" && (
            <Field label="Jenis Koreksi">
              <select className="input" value={form.correction_type} onChange={(e) => setForm({ ...form, correction_type: e.target.value })}>
                <option value="in">Lupa Check-in</option>
                <option value="out">Lupa Check-out</option>
              </select>
            </Field>
          )}
          <Field label="Alasan" hint="Jelaskan secara singkat agar atasan/HRD mudah memverifikasi.">
            <textarea required minLength={5} rows={3} className="input" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Contoh: Demam sejak pagi, ada surat dokter" />
          </Field>
          <Field label="Lampiran (opsional)" hint="Surat dokter / bukti pendukung. Maks 3MB.">
            <input type="file" accept="image/*,application/pdf" className="input" onChange={(e) => onFile(e.target.files?.[0])} />
          </Field>
        </form>
      </Modal>

      <Modal open={!!detail} onClose={() => setDetail(null)} title="Detail Pengajuan">
        {detail && (
          <div className="space-y-4 text-sm">
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">{detail.item.type_label} · {STATUS_TEXT[detail.item.status]}</div>
              <div className="mt-1 text-slate-600">{fmtDate(detail.item.start_date)} — {fmtDate(detail.item.end_date)} ({detail.item.duration_label})</div>
              <div className="mt-2 text-slate-600">{detail.item.reason}</div>
              {detail.item.attachment_url && <a className="link mt-2 inline-block" href={detail.item.attachment_url} target="_blank">Lihat lampiran</a>}
            </div>
            <div>
              <div className="mb-2 font-semibold text-slate-700">Riwayat Persetujuan</div>
              {detail.approvals?.length ? (
                <ol className="space-y-2 border-l-2 border-slate-100 pl-4">
                  {detail.approvals.map((a: any) => (
                    <li key={a.id}>
                      <div className="text-slate-700"><b>Level {a.level}</b> · {a.action === "approved" ? "Disetujui" : a.action === "rejected" ? "Ditolak" : a.action === "forwarded" ? "Diteruskan" : "Dibatalkan"} oleh {a.approver_name ?? "Sistem"}</div>
                      {a.comment && <div className="text-slate-500">"{a.comment}"</div>}
                      <div className="text-xs text-slate-400">{fmtDateTime(a.acted_at)}</div>
                    </li>
                  ))}
                </ol>
              ) : <div className="text-slate-400">Belum ada keputusan.</div>}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
