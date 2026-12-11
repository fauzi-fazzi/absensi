/** Pengajuan izin/cuti/koreksi milik karyawan (FR-LVE-01). */
import React, { useCallback, useEffect, useState } from "react";
import { api, downloadApiFile, errMsg, type LeaveRequest } from "../lib/api";
import { useToast } from "../lib/router";
import { Card, EmptyState, Field, Modal, PageHeader, Pagination, Spinner, StatCard, Tabs, ConfirmButton } from "../components/ui";
import { fmtDate, fmtDateTime, todayLocal } from "../lib/format";
import { getPosition } from "../lib/geo";
import { useAuth } from "../lib/auth";

const STATUS_BADGE: Record<string, string> = {
  pending_l1: "bg-amber-100 text-amber-700", pending_security: "bg-indigo-100 text-indigo-700",
  pending_hrd: "bg-sky-100 text-sky-700",
  approved: "bg-emerald-100 text-emerald-700", rejected: "bg-red-100 text-red-700", cancelled: "bg-slate-100 text-slate-500",
};
const STATUS_TEXT: Record<string, string> = {
  pending_l1: "Menunggu Atasan", pending_security: "Menunggu Security", pending_hrd: "Menunggu HRD",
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
  const [form, setForm] = useState({ type: "izin", start_date: todayLocal(), end_date: todayLocal(), reason: "", correction_type: "out", leave_type_code: "CUTI_TAHUNAN", half_day: false, half_day_period: "am", attachment: "" });
  const [leaveTypes, setLeaveTypes] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  const [fieldItems, setFieldItems] = useState<any[]>([]);
  const [fieldOpen, setFieldOpen] = useState(false);
  const [fieldBusy, setFieldBusy] = useState(false);
  const [fieldForm, setFieldForm] = useState({
    label: "Kunjungan klien", lat: "", lng: "", radius_m: 200,
    start_at: "", end_at: "", reason: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [l, b, f, lt] = await Promise.all([
        api<{ items: LeaveRequest[] }>(`/api/leaves?mine=1&limit=100`),
        user?.employee_id ? api<any>(`/api/leaves/balance/${user.employee_id}`) : Promise.resolve(null),
        api<{ items: any[] }>(`/api/field-assignment-requests?mine=1`).catch(() => ({ items: [] })),
        api<{ items: any[] }>(`/api/leaves/types`).catch(() => ({ items: [] })),
      ]);
      setItems(l.items);
      setBalance(b);
      setFieldItems(f.items);
      setLeaveTypes(lt.items);
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setLoading(false); }
  }, [user?.employee_id]);

  useEffect(() => { load(); }, [load]);

  const filtered = tab === "all" ? items : items.filter((i) => i.status === tab);
  const pending = items.filter((i) => ["pending_l1", "pending_security", "pending_hrd"].includes(i.status)).length;
  const selectedLeaveType = leaveTypes.find((t) => t.code === form.leave_type_code);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body: any = {
        type: form.type, start_date: form.start_date, end_date: form.end_date, reason: form.reason,
      };
      if (form.type === "cuti") body.leave_type_code = form.leave_type_code;
      if (form.type !== "koreksi" && form.half_day) {
        body.half_day = true;
        body.half_day_period = form.half_day_period;
      }
      if (form.type === "koreksi") {
        body.correction_type = form.correction_type;
        body.correction_time = `${form.start_date}T${form.correction_type === "in" ? "09:00:00" : "17:00:00"}`;
      }
      if (form.attachment) body.attachment = form.attachment;
      await api("/api/leaves", { body });
      toast("Pengajuan berhasil dikirim", "success");
      setOpen(false);
      setForm({ type: "izin", start_date: todayLocal(), end_date: todayLocal(), reason: "", correction_type: "out", leave_type_code: "CUTI_TAHUNAN", half_day: false, half_day_period: "am", attachment: "" });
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

  const useMyLocation = async () => {
    try {
      const pos = await getPosition();
      setFieldForm((f) => ({ ...f, lat: pos.lat.toFixed(6), lng: pos.lng.toFixed(6) }));
      toast("Lokasi saat ini tersinkron.", "success");
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const openFieldModal = () => {
    setFieldOpen(true);
    if (!fieldForm.lat || !fieldForm.lng) useMyLocation();
  };

  const submitField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fieldForm.lat || !fieldForm.lng) { toast("Sinkronkan lokasi terlebih dahulu.", "error"); return; }
    setFieldBusy(true);
    try {
      await api("/api/field-assignment-requests", {
        body: {
          label: fieldForm.label,
          lat: fieldForm.lat ? Number(fieldForm.lat) : undefined,
          lng: fieldForm.lng ? Number(fieldForm.lng) : undefined,
          radius_m: Number(fieldForm.radius_m),
          start_at: fieldForm.start_at,
          end_at: fieldForm.end_at,
          reason: fieldForm.reason,
        },
      });
      toast("Pengajuan tugas luar dikirim dan menunggu persetujuan.", "success");
      setFieldOpen(false);
      setFieldForm({ label: "Kunjungan klien", lat: "", lng: "", radius_m: 200, start_at: "", end_at: "", reason: "" });
      load();
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setFieldBusy(false); }
  };

  const cancelField = async (id: number) => {
    try { await api(`/api/field-assignment-requests/${id}/cancel`, { body: {} }); toast("Pengajuan tugas luar dibatalkan", "success"); load(); }
    catch (e) { toast(errMsg(e), "error"); }
  };

  return (
    <div>
      <PageHeader
        title="Pengajuan Saya"
        subtitle="Ajukan izin, cuti, sakit, koreksi absen, atau tugas luar"
        actions={<button className="btn-primary" onClick={() => setOpen(true)}>+ Pengajuan Baru</button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-brand-50 px-4 py-2.5 text-xs text-brand-800">
        <b>Alur persetujuan:</b>
        <span>Atasan divisi</span><span className="text-brand-400">→</span>
        <span>Security</span><span className="text-brand-400">→</span>
        <span>HRD (final)</span>
        <span className="text-brand-500/80">· Status setiap pengajuan terlihat di daftar bawah.</span>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Menunggu" value={pending} hint="pengajuan aktif" tone={pending ? "warning" : "default"} />
        <StatCard label="Disetujui" value={items.filter((i) => i.status === "approved").length} tone="success" />
        <StatCard label="Sisa Cuti" value={`${balance?.remaining ?? 0} hari`} hint={balance ? `terpakai ${balance.used} dari ${balance.quota}` : ""} tone="info" />
        <StatCard label="Total Pengajuan" value={items.length} />
      </div>

      <Card className="mt-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div>
            <div className="font-semibold text-slate-800">Tugas Luar</div>
            <div className="text-xs text-slate-500">Ajukan izin bekerja di luar kantor (area geofence khusus). Butuh persetujuan atasan/HRD.</div>
          </div>
          <button className="btn-primary !py-1.5 !text-xs" onClick={openFieldModal}>+ Ajukan Tugas Luar</button>
        </div>
        {fieldItems.length === 0 ? (
          <div className="px-4 py-4 text-sm text-slate-500">Belum ada pengajuan tugas luar.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {fieldItems.map((f) => {
              const cls = f.status === "approved" ? "bg-emerald-100 text-emerald-700"
                : f.status === "rejected" ? "bg-red-100 text-red-700"
                : f.status === "cancelled" ? "bg-slate-100 text-slate-500" : "bg-amber-100 text-amber-700";
              const label = f.status === "approved" ? "Disetujui" : f.status === "rejected" ? "Ditolak" : f.status === "cancelled" ? "Dibatalkan" : "Menunggu";
              return (
                <div key={f.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-sm">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-800">{f.label ?? "Tugas Luar"}</span>
                      <span className={`badge ${cls}`}>{label}</span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {fmtDateTime(f.start_at)} – {fmtDateTime(f.end_at)} · radius {f.radius_m} m
                    </div>
                    <div className="mt-1 text-xs text-slate-500">{f.reason}</div>
                    {f.decision_note && <div className="mt-1 text-xs text-slate-400">Catatan: {f.decision_note}</div>}
                  </div>
                  {f.status === "pending" && (
                    <ConfirmButton className="btn-secondary !py-1 !text-xs" message="batalkan pengajuan tugas luar?" onConfirm={() => cancelField(f.id)}>Batalkan</ConfirmButton>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {leaveTypes.some((t) => t.category === "normative") && (
        <Card className="card-pad mt-4">
          <div className="text-sm font-semibold text-slate-800">Referensi Cuti Normatif</div>
          <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
            {leaveTypes.filter((t) => t.category === "normative").map((t) => (
              <div key={t.code} className="rounded-lg bg-slate-50 px-3 py-2">
                <div className="font-medium text-slate-700">{t.name}</div>
                <div className="text-slate-500">{t.days} hari{t.requires_document ? " · wajib lampiran" : ""}</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="mt-4 flex items-center justify-between">
        <Tabs active={tab} onChange={setTab} tabs={[
          { key: "all", label: "Semua", count: items.length },
          { key: "pending_l1", label: "Menunggu Atasan" },
          { key: "pending_security", label: "Menunggu Security" },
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
                    {l.permit_code && (
                      <div className="mt-1 text-xs">
                        Surat digital: <a className="link font-mono" href={`#/verify/${l.permit_token ?? l.permit_code}`}>{l.permit_code}</a>
                        <button
                          className="btn-secondary ml-2 !px-2 !py-0.5 text-[11px]"
                          onClick={() => downloadApiFile(`/api/permits/${encodeURIComponent(l.permit_code!)}/letter.pdf`, `surat-${l.permit_code!.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`)}
                        >
                          Unduh PDF
                        </button>
                      </div>
                    )}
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
              <option value="tidak_berangkat">Tidak Berangkat (tidak masuk kerja)</option>
              <option value="cuti">Cuti</option>
              <option value="sakit">Sakit</option>
              <option value="koreksi">Koreksi Absen (lupa check-in/out)</option>
            </select>
          </Field>
          {form.type === "cuti" && (
            <Field label="Jenis Cuti" hint={
              selectedLeaveType?.category === "annual"
                ? `Sisa cuti tahunan: ${balance?.remaining ?? 0} dari ${balance?.quota ?? 0} hari`
                : selectedLeaveType
                  ? `Jatah ${selectedLeaveType.name}: ${selectedLeaveType.days} hari${selectedLeaveType.requires_document ? " · wajib lampiran" : ""}`
                  : undefined
            }>
              <select className="input" value={form.leave_type_code} onChange={(e) => setForm({ ...form, leave_type_code: e.target.value })}>
                {leaveTypes.length === 0 && <option value="CUTI_TAHUNAN">Cuti Tahunan</option>}
                {leaveTypes.map((t) => (
                  <option key={t.code} value={t.code}>{t.name}{t.category === "annual" ? "" : ` (maks ${t.days} hari)`}</option>
                ))}
              </select>
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label={form.type === "koreksi" ? "Tanggal Koreksi" : "Tanggal Mulai"}>
              <input type="date" required className="input" value={form.start_date} onChange={(e) => {
                const v = e.target.value;
                setForm((f) => ({ ...f, start_date: v, end_date: f.end_date < v ? v : f.end_date }));
              }} />
            </Field>
            {form.type !== "koreksi" && (
              <Field label="Tanggal Selesai">
                <input type="date" required className="input" value={form.end_date} min={form.start_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
              </Field>
            )}
          </div>
          {form.type !== "koreksi" && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 px-3 py-2">
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={form.half_day}
                  onChange={(e) => setForm((f) => ({ ...f, half_day: e.target.checked, end_date: e.target.checked ? f.start_date : f.end_date }))} />
                Setengah hari
              </label>
              {form.half_day && (
                <select className="input !w-auto !py-1" value={form.half_day_period} onChange={(e) => setForm({ ...form, half_day_period: e.target.value })}>
                  <option value="am">Pagi</option>
                  <option value="pm">Siang</option>
                </select>
              )}
              <span className="text-xs text-slate-500">Setengah hari dihitung 0,5 hari.</span>
            </div>
          )}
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

      <Modal open={fieldOpen} onClose={() => setFieldOpen(false)} title="Ajukan Tugas Luar" footer={
        <>
          <button className="btn-secondary" onClick={() => setFieldOpen(false)}>Batal</button>
          <button className="btn-primary" form="field-form" disabled={fieldBusy}>{fieldBusy ? "Mengirim..." : "Kirim Pengajuan"}</button>
        </>
      }>
        <form id="field-form" onSubmit={submitField} className="space-y-4">
          <Field label="Label / Keperluan">
            <input className="input" required value={fieldForm.label} onChange={(e) => setFieldForm({ ...fieldForm, label: e.target.value })} placeholder="Kunjungan klien - Sudirman" />
          </Field>

          <Field label="Lokasi Tugas" hint="Otomatis mengikuti lokasi perangkat Anda saat ini (± radius 200 m).">
            {fieldForm.lat && fieldForm.lng ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-emerald-800">{Number(fieldForm.lat).toFixed(5)}, {Number(fieldForm.lng).toFixed(5)}</span>
                  <a className="link text-xs" target="_blank" rel="noopener noreferrer"
                    href={`https://www.openstreetmap.org/?mlat=${fieldForm.lat}&mlon=${fieldForm.lng}#map=17/${fieldForm.lat}/${fieldForm.lng}`}>
                    Buka di Maps
                  </a>
                </div>
                <div className="mt-1 text-xs text-emerald-700">Lokasi tersinkron dengan perangkat Anda.</div>
                <button type="button" className="btn-secondary mt-2 !py-1 !text-xs" onClick={useMyLocation}>Perbarui Lokasi</button>
              </div>
            ) : (
              <button type="button" className="btn-secondary w-full" onClick={useMyLocation}>Sinkronkan Lokasi Saat Ini</button>
            )}
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Mulai *"><input type="datetime-local" required className="input" value={fieldForm.start_at} onChange={(e) => setFieldForm({ ...fieldForm, start_at: e.target.value })} /></Field>
            <Field label="Selesai *"><input type="datetime-local" required className="input" value={fieldForm.end_at} onChange={(e) => setFieldForm({ ...fieldForm, end_at: e.target.value })} /></Field>
          </div>
          <Field label="Alasan *" hint="Jelaskan tujuan tugas luar agar atasan/HRD mudah menyetujui.">
            <textarea required minLength={5} rows={3} className="input" value={fieldForm.reason} onChange={(e) => setFieldForm({ ...fieldForm, reason: e.target.value })} placeholder="Contoh: Meeting dengan klien di lokasi proyek" />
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
            {detail.item.permit_code && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm">
                <div className="font-semibold text-emerald-800">Surat digital</div>
                <div className="mt-1">
                  <a className="link font-mono" href={`#/verify/${detail.item.permit_token ?? detail.item.permit_code}`}>{detail.item.permit_code}</a>
                  <button
                    className="btn-secondary ml-2 !px-2 !py-0.5 text-[11px]"
                    onClick={() => downloadApiFile(`/api/permits/${encodeURIComponent(detail.item.permit_code!)}/letter.pdf`, `surat-${detail.item.permit_code!.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`)}
                  >
                    Unduh PDF
                  </button>
                  <span className="ml-2 text-xs text-emerald-700">Tunjukkan kode/QR ini di gate.</span>
                </div>
              </div>
            )}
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
