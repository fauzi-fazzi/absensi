/** Detail karyawan: info, absensi, wajah & consent, izin, dan shift. */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg, type AttendanceLog, type Employee, type LeaveRequest } from "../lib/api";
import { Link, useToast } from "../lib/router";
import { can, useAuth } from "../lib/auth";
import {
  Avatar, Badge, Card, ConfirmButton, EmptyState, Field, Modal, PageHeader, ScorePill, SourceBadge,
  Spinner, StatusBadge, Tabs,
} from "../components/ui";
import { fmtDate, fmtDateTime, fmtDuration, fmtTime, todayLocal } from "../lib/format";

type FaceTemplate = {
  id: number; model_version: string; quality_score: number; is_active: boolean; created_at: string;
  deactivated_at?: string | null; document_version?: string | null; approved_at?: string | null;
  review_thumb_url?: string | null;
};
type DetailResponse = {
  employee: Employee & { manager_id?: number | null };
  locations: { id: number; name: string; code: string; policy: string }[];
  shift: any | null;
  templates: FaceTemplate[];
  consent: { id: number; version: string; approved_at: string } | null;
  face_view_url?: string | null;
  stats: { leave?: any; attendance_30d?: any } | null;
};
type Department = { id: number; name: string };
type LocationOption = { id: number; name: string; code: string };

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  active: { label: "Aktif", cls: "bg-emerald-100 text-emerald-700" },
  inactive: { label: "Nonaktif", cls: "bg-slate-100 text-slate-600" },
  resigned: { label: "Resign", cls: "bg-red-100 text-red-700" },
};
const ENROLL_BADGE: Record<string, { label: string; cls: string }> = {
  not_enrolled: { label: "Belum Terdaftar", cls: "bg-slate-100 text-slate-600" },
  pending_review: { label: "Perlu Review", cls: "bg-amber-100 text-amber-700" },
  enrolled: { label: "Terdaftar", cls: "bg-emerald-100 text-emerald-700" },
};
const LEAVE_BADGE: Record<string, { label: string; cls: string }> = {
  pending_l1: { label: "Menunggu Atasan", cls: "bg-amber-100 text-amber-700" },
  pending_hrd: { label: "Menunggu HRD", cls: "bg-sky-100 text-sky-700" },
  approved: { label: "Disetujui", cls: "bg-emerald-100 text-emerald-700" },
  rejected: { label: "Ditolak", cls: "bg-red-100 text-red-700" },
  cancelled: { label: "Dibatalkan", cls: "bg-slate-100 text-slate-600" },
};

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function EmployeeDetailPage({ id }: { id: number }) {
  const { user } = useAuth();
  const isHrd = can(user, "hrd");

  const [tab, setTab] = useState("info");
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setDetail(await api<DetailResponse>(`/api/employees/${id}`));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <Spinner label="Memuat data karyawan..." />;
  if (error || !detail) {
    return (
      <div>
        <PageHeader title="Detail Karyawan" actions={<Link to="/employees" className="btn-secondary">Kembali</Link>} />
        <Card className="card-pad"><EmptyState title="Gagal memuat" description={error || "Data tidak ditemukan."} /></Card>
      </div>
    );
  }

  const emp = detail.employee;
  const st = STATUS_BADGE[emp.status] ?? { label: emp.status, cls: "bg-slate-100 text-slate-600" };
  const en = ENROLL_BADGE[emp.enrollment_status] ?? { label: emp.enrollment_status, cls: "bg-slate-100 text-slate-600" };

  return (
    <div>
      <PageHeader
        title="Detail Karyawan"
        subtitle={<>#{emp.id} · <Link to="/employees" className="link">Daftar karyawan</Link></>}
        actions={<Link to="/employees" className="btn-secondary">Kembali</Link>}
      />

      <Card className="card-pad mb-4">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={emp.name} src={emp.photo_url} size={64} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900">{emp.name}</h2>
              <Badge className={st.cls}>{st.label}</Badge>
              <Badge className={en.cls}>{en.label}</Badge>
            </div>
            <div className="mt-1 text-sm text-slate-500">
              NIP <span className="font-mono">{emp.nip}</span>
              {emp.position ? ` · ${emp.position}` : ""}
              {emp.department_name ? ` · ${emp.department_name}` : ""}
            </div>
          </div>
        </div>
      </Card>

      <div className="mb-4">
        <Tabs
          tabs={[
            { key: "info", label: "Info" },
            { key: "attendance", label: "Absensi" },
            { key: "face", label: "Wajah & Consent" },
            { key: "leaves", label: "Izin" },
            { key: "shift", label: "Shift" },
          ]}
          active={tab}
          onChange={setTab}
        />
      </div>

      {tab === "info" && <InfoTab detail={detail} isHrd={isHrd} onChanged={load} />}
      {tab === "attendance" && <AttendanceTab id={id} />}
      {tab === "face" && <FaceTab id={id} detail={detail} isHrd={isHrd} onChanged={load} />}
      {tab === "leaves" && <LeavesTab id={id} />}
      {tab === "shift" && <ShiftTab id={id} isHrd={isHrd} />}
    </div>
  );
}

/* --------------------------------- Info ---------------------------------- */

function InfoTab({ detail, isHrd, onChanged }: { detail: DetailResponse; isHrd: boolean; onChanged: () => void }) {
  const { toast } = useToast();
  const emp = detail.employee;
  const [departments, setDepartments] = useState<Department[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [managers, setManagers] = useState<Employee[]>([]);
  const [form, setForm] = useState({
    name: emp.name, email: emp.email ?? "", phone: emp.phone ?? "", position: emp.position ?? "",
    department_id: emp.department_id ? String(emp.department_id) : "",
    manager_id: (emp as any).manager_id ? String((emp as any).manager_id) : "",
    join_date: emp.join_date ?? "", location_ids: detail.locations.map((l) => l.id) as number[],
  });
  const [saving, setSaving] = useState(false);
  const [showStatus, setShowStatus] = useState(false);

  useEffect(() => {
    api<{ items: Department[] }>("/api/departments").then((d) => setDepartments(d.items)).catch(() => {});
    api<{ items: LocationOption[] }>("/api/locations").then((d) => setLocations(d.items)).catch(() => {});
    api<{ items: Employee[] }>("/api/employees?limit=500&status=active").then((d) => setManagers(d.items)).catch(() => {});
  }, []);

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const toggleLocation = (locId: number) =>
    set({ location_ids: form.location_ids.includes(locId) ? form.location_ids.filter((x) => x !== locId) : [...form.location_ids, locId] });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api(`/api/employees/${emp.id}`, {
        method: "PUT",
        body: {
          name: form.name, email: form.email || null, phone: form.phone || null, position: form.position || null,
          department_id: form.department_id || null, manager_id: form.manager_id || null,
          join_date: form.join_date || null, location_ids: form.location_ids,
        },
      });
      toast("Data karyawan diperbarui.", "success");
      onChanged();
    } catch (err) {
      toast(errMsg(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="card-pad">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-slate-800">Informasi Karyawan</h3>
        {isHrd && (
          <button className="btn-secondary" onClick={() => setShowStatus(true)}>Ubah Status</button>
        )}
      </div>

      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nama"><input className="input" disabled={!isHrd} value={form.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="NIP"><input className="input" disabled value={emp.nip} /></Field>
          <Field label="Email"><input className="input" type="email" disabled={!isHrd} value={form.email} onChange={(e) => set({ email: e.target.value })} /></Field>
          <Field label="Telepon"><input className="input" disabled={!isHrd} value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
          <Field label="Jabatan"><input className="input" disabled={!isHrd} value={form.position} onChange={(e) => set({ position: e.target.value })} /></Field>
          <Field label="Tanggal Masuk"><input className="input" type="date" disabled={!isHrd} value={form.join_date} onChange={(e) => set({ join_date: e.target.value })} /></Field>
          <Field label="Departemen">
            <select className="input" disabled={!isHrd} value={form.department_id} onChange={(e) => set({ department_id: e.target.value })}>
              <option value="">- Tanpa departemen -</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label="Atasan Langsung">
            <select className="input" disabled={!isHrd} value={form.manager_id} onChange={(e) => set({ manager_id: e.target.value })}>
              <option value="">- Tanpa atasan -</option>
              {managers.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.nip})</option>)}
            </select>
          </Field>
        </div>

        <div>
          <div className="label">Lokasi Kerja</div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {locations.map((l) => (
              <label key={l.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                <input type="checkbox" disabled={!isHrd} checked={form.location_ids.includes(l.id)} onChange={() => toggleLocation(l.id)} />
                <span>{l.name}</span>
                <span className="text-xs text-slate-400">{l.code}</span>
              </label>
            ))}
            {locations.length === 0 && <div className="text-sm text-slate-400">Belum ada lokasi.</div>}
          </div>
        </div>

        {isHrd && (
          <div className="flex justify-end border-t border-slate-100 pt-4">
            <button className="btn-primary" disabled={saving}>{saving ? "Menyimpan..." : "Simpan Perubahan"}</button>
          </div>
        )}
      </form>

      <Modal open={showStatus} onClose={() => setShowStatus(false)} title="Ubah Status Karyawan">
        <StatusForm emp={emp} onCancel={() => setShowStatus(false)} onSaved={() => { setShowStatus(false); onChanged(); }} />
      </Modal>
    </Card>
  );
}

function StatusForm({ emp, onCancel, onSaved }: { emp: Employee; onCancel: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [status, setStatus] = useState(emp.status);
  const [resignDate, setResignDate] = useState(emp.resign_date ?? todayLocal());
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const data = await api<{ message?: string }>(`/api/employees/${emp.id}/status`, {
        method: "POST",
        body: { status, resign_date: status === "resigned" ? resignDate : undefined },
      });
      toast(data.message ?? "Status diperbarui.", "success");
      onSaved();
    } catch (err) {
      toast(errMsg(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Status">
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value as Employee["status"])}>
          <option value="active">Aktif</option>
          <option value="inactive">Nonaktif</option>
          <option value="resigned">Resign</option>
        </select>
      </Field>
      {status === "resigned" && (
        <Field label="Tanggal Resign">
          <input className="input" type="date" value={resignDate} onChange={(e) => setResignDate(e.target.value)} />
        </Field>
      )}
      <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
        Karyawan nonaktif/resign tidak dapat melakukan absensi. Akun login akan dinonaktifkan.
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onCancel}>Batal</button>
        <button className="btn-primary" disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</button>
      </div>
    </form>
  );
}

/* ------------------------------- Absensi --------------------------------- */

function AttendanceTab({ id }: { id: number }) {
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(todayLocal());
  const [items, setItems] = useState<AttendanceLog[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<{ items: AttendanceLog[]; summary: any }>(
        `/api/attendance/history?employee_id=${id}&from=${from}&to=${to}`,
      );
      setItems(data.items);
      setSummary(data.summary);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [id, from, to]);

  useEffect(() => { load(); }, [load]);

  const s = summary?.monthly ?? summary ?? {};

  return (
    <div className="space-y-4">
      <Card className="card-pad">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Dari"><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Sampai"><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <div className="flex items-end"><button className="btn-secondary w-full" onClick={load}>Terapkan</button></div>
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="card-pad"><div className="text-xs uppercase text-slate-500">Hadir</div><div className="text-xl font-bold text-emerald-600">{s.present_days ?? "-"}</div></Card>
        <Card className="card-pad"><div className="text-xs uppercase text-slate-500">Terlambat</div><div className="text-xl font-bold text-amber-600">{s.late_days ?? "-"}</div></Card>
        <Card className="card-pad"><div className="text-xs uppercase text-slate-500">Alpa</div><div className="text-xl font-bold text-red-600">{s.absent_days ?? "-"}</div></Card>
        <Card className="card-pad"><div className="text-xs uppercase text-slate-500">Lembur</div><div className="text-xl font-bold text-sky-600">{fmtDuration(s.overtime_minutes ?? 0)}</div></Card>
        <Card className="card-pad"><div className="text-xs uppercase text-slate-500">Jam Kerja</div><div className="text-xl font-bold text-slate-800">{fmtDuration(s.work_minutes ?? 0)}</div></Card>
      </div>

      {error && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat riwayat absensi..." />
          ) : items.length === 0 ? (
            <EmptyState title="Tidak ada absensi" description="Tidak ada data pada rentang tanggal ini." />
          ) : (
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Tanggal</th>
                  <th className="th">Tipe</th>
                  <th className="th">Jam</th>
                  <th className="th">Status</th>
                  <th className="th">Skor Match</th>
                  <th className="th">Sumber</th>
                  <th className="th">Catatan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((log) => (
                  <tr key={log.id}>
                    <td className="td">{fmtDate(log.work_date ?? log.event_time)}</td>
                    <td className="td">{log.type === "in" ? "Masuk" : "Pulang"}</td>
                    <td className="td">{fmtTime(log.event_time)}</td>
                    <td className="td"><StatusBadge status={log.status} /></td>
                    <td className="td"><ScorePill value={log.match_score} /></td>
                    <td className="td"><SourceBadge source={log.source} /></td>
                    <td className="td max-w-[280px] truncate text-xs text-slate-500" title={log.notes ?? ""}>{log.notes ?? "-"}</td>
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

/* --------------------------- Wajah & Consent ----------------------------- */

function FaceTab({ id, detail, isHrd, onChanged }: { id: number; detail: DetailResponse; isHrd: boolean; onChanged: () => void }) {
  const { toast } = useToast();
  const [templates, setTemplates] = useState<FaceTemplate[]>(detail.templates);
  const [loading, setLoading] = useState(false);
  const faceUrl = templates.find((t) => t.is_active && t.review_thumb_url)?.review_thumb_url ?? detail.face_view_url ?? null;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<{ items: FaceTemplate[] }>(`/api/enrollment/templates/${id}`);
      setTemplates(data.items);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setLoading(false);
    }
  }, [id, toast]);

  useEffect(() => { load(); }, [load]);

  const removeTemplates = async (mode: "delete" | "deactivate") => {
    try {
      await api(`/api/enrollment/templates/${id}?mode=${mode}`, { method: "DELETE" });
      toast(mode === "delete" ? "Template wajah dihapus." : "Template wajah dinonaktifkan.", "success");
      load();
      onChanged();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  return (
    <div className="space-y-4">
      <Card className="card-pad">
        <h3 className="mb-3 font-semibold text-slate-800">Tampilan Wajah</h3>
        <div className="flex flex-wrap items-center gap-4">
          {faceUrl ? (
            <img src={faceUrl} alt={`Wajah ${detail.employee.name}`} className="h-32 w-32 rounded-xl object-cover ring-2 ring-slate-200" />
          ) : (
            <div className="flex h-32 w-32 flex-col items-center justify-center rounded-xl bg-slate-100 text-center text-[11px] text-slate-400">
              Belum ada foto referensi
            </div>
          )}
          <div className="max-w-md text-xs text-slate-500">
            <p>
              Foto referensi diambil otomatis dari frame frontal saat enrollment (retensi terbatas) atau foto profil yang disetujui.
              Template biometrik tetap tersimpan terenkripsi dan tidak dapat direkonstruksi menjadi foto.
            </p>
            {!faceUrl && <p className="mt-1">Lakukan enrollment untuk menghasilkan foto referensi wajah.</p>}
          </div>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="card-pad">
          <h3 className="mb-3 font-semibold text-slate-800">Status Consent</h3>
          {detail.consent ? (
            <div className="space-y-1 text-sm">
              <div className="flex items-center gap-2">
                <Badge className="bg-emerald-100 text-emerald-700">Disetujui</Badge>
                <span className="text-slate-600">versi {detail.consent.version}</span>
              </div>
              <div className="text-xs text-slate-500">Disetujui pada {fmtDateTime(detail.consent.approved_at)}</div>
            </div>
          ) : (
            <Badge className="bg-red-100 text-red-700">Belum ada consent</Badge>
          )}
          <div className="mt-3 text-xs text-slate-500">
            Enrollment hanya dapat dilakukan setelah karyawan menyetujui pemrosesan biometrik wajah.
          </div>
        </Card>

        <Card className="card-pad">
          <h3 className="mb-3 font-semibold text-slate-800">Template Aktif</h3>
          <div className="text-2xl font-bold text-slate-900">{templates.filter((t) => t.is_active).length}</div>
          <div className="text-xs text-slate-500">dari {templates.length} total template</div>
        </Card>

        <Card className="card-pad">
          <h3 className="mb-3 font-semibold text-slate-800">Aksi</h3>
          <div className="flex flex-wrap gap-2">
            <Link to={`/enrollment?employee=${id}`} className="btn-primary">Ke Halaman Enrollment</Link>
            {isHrd && templates.length > 0 && (
              <>
                <ConfirmButton className="btn-secondary" message="Nonaktifkan" onConfirm={() => removeTemplates("deactivate")}>
                  Nonaktifkan
                </ConfirmButton>
                <ConfirmButton className="btn-danger" message="Hapus wajah" onConfirm={() => removeTemplates("delete")}>
                  Reset Wajah
                </ConfirmButton>
              </>
            )}
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat template..." />
          ) : templates.length === 0 ? (
            <EmptyState title="Belum ada template wajah" description="Karyawan belum melakukan enrollment wajah." />
          ) : (
            <table className="w-full min-w-[640px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Foto</th>
                  <th className="th">ID</th>
                  <th className="th">Model</th>
                  <th className="th">Kualitas</th>
                  <th className="th">Status</th>
                  <th className="th">Dibuat</th>
                  <th className="th">Consent</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {templates.map((t) => (
                  <tr key={t.id}>
                    <td className="td">
                      {t.review_thumb_url
                        ? <img src={t.review_thumb_url} alt="Foto referensi" className="h-10 w-10 rounded-lg object-cover ring-1 ring-slate-200" />
                        : <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-[9px] text-slate-400">-</div>}
                    </td>
                    <td className="td font-mono text-xs">#{t.id}</td>
                    <td className="td text-xs">{t.model_version}</td>
                    <td className="td">{Math.round(t.quality_score ?? 0)}/100</td>
                    <td className="td">
                      <Badge className={t.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600"}>
                        {t.is_active ? "Aktif" : "Nonaktif"}
                      </Badge>
                    </td>
                    <td className="td">{fmtDateTime(t.created_at)}</td>
                    <td className="td text-xs text-slate-500">{t.document_version ? `${t.document_version}` : "-"}</td>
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

/* --------------------------------- Izin ---------------------------------- */

function LeavesTab({ id }: { id: number }) {
  const [items, setItems] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    setLoading(true);
    api<{ items: LeaveRequest[] }>(`/api/leaves?employee_id=${id}&limit=100`)
      .then((d) => setItems(d.items))
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [id]);

  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        {loading ? (
          <Spinner label="Memuat pengajuan..." />
        ) : error ? (
          <div className="p-4 text-sm text-red-600">{error}</div>
        ) : items.length === 0 ? (
          <EmptyState title="Belum ada pengajuan" description="Tidak ada izin/cuti/koreksi untuk karyawan ini." />
        ) : (
          <table className="w-full min-w-[720px]">
            <thead className="border-b border-slate-100 bg-slate-50/60">
              <tr>
                <th className="th">Jenis</th>
                <th className="th">Tanggal</th>
                <th className="th">Durasi</th>
                <th className="th">Status</th>
                <th className="th">Diajukan</th>
                <th className="th">Alasan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((l) => {
                const b = LEAVE_BADGE[l.status] ?? { label: l.status, cls: "bg-slate-100 text-slate-600" };
                return (
                  <tr key={l.id}>
                    <td className="td">{l.type_label}</td>
                    <td className="td">{fmtDate(l.start_date)} – {fmtDate(l.end_date)}</td>
                    <td className="td">{l.duration_label ?? `${l.days} hari`}</td>
                    <td className="td"><Badge className={b.cls}>{b.label}</Badge></td>
                    <td className="td">{fmtDateTime(l.created_at)}</td>
                    <td className="td max-w-[300px] truncate text-xs text-slate-500" title={l.reason}>{l.reason}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </Card>
  );
}

/* --------------------------------- Shift --------------------------------- */

function ShiftTab({ id, isHrd }: { id: number; isHrd: boolean }) {
  const { toast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [shifts, setShifts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showAssign, setShowAssign] = useState(false);
  const [form, setForm] = useState({ shift_id: "", effective_from: todayLocal(), effective_to: "" });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<{ items: any[] }>(`/api/shift-assignments?employee_id=${id}`);
      setItems(data.items);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const openAssign = async () => {
    setShowAssign(true);
    try {
      const data = await api<{ items: any[] }>("/api/shifts");
      setShifts(data.items);
      if (!form.shift_id && data.items.length) setForm((f) => ({ ...f, shift_id: String(data.items[0].id) }));
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api("/api/shift-assignments", {
        method: "POST",
        body: { employee_id: id, shift_id: Number(form.shift_id), effective_from: form.effective_from, effective_to: form.effective_to || null },
      });
      toast("Shift ditugaskan.", "success");
      setShowAssign(false);
      load();
    } catch (err) {
      toast(errMsg(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (assignmentId: number) => {
    try {
      await api(`/api/shift-assignments/${assignmentId}`, { method: "DELETE" });
      toast("Penugasan shift dihapus.", "success");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  return (
    <div className="space-y-4">
      {isHrd && (
        <div className="flex justify-end">
          <button className="btn-primary" onClick={openAssign}>+ Tugaskan Shift</button>
        </div>
      )}

      {error && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat penugasan shift..." />
          ) : items.length === 0 ? (
            <EmptyState title="Belum ada penugasan shift" description="Karyawan ini belum memiliki penugasan shift." />
          ) : (
            <table className="w-full min-w-[640px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Shift</th>
                  <th className="th">Jam</th>
                  <th className="th">Berlaku Dari</th>
                  <th className="th">Berlaku Sampai</th>
                  {isHrd && <th className="th text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((a) => (
                  <tr key={a.id}>
                    <td className="td font-medium">{a.shift_name}</td>
                    <td className="td">{a.start_time} – {a.end_time}</td>
                    <td className="td">{fmtDate(a.effective_from)}</td>
                    <td className="td">{a.effective_to ? fmtDate(a.effective_to) : "Sekarang"}</td>
                    {isHrd && (
                      <td className="td text-right">
                        <ConfirmButton className="btn-secondary !px-2.5 !py-1 text-xs !text-red-600" message="Hapus" onConfirm={() => remove(a.id)}>
                          Hapus
                        </ConfirmButton>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Modal open={showAssign} onClose={() => setShowAssign(false)} title="Tugaskan Shift">
        <form onSubmit={submit} className="space-y-4">
          <Field label="Shift">
            <select className="input" required value={form.shift_id} onChange={(e) => setForm({ ...form, shift_id: e.target.value })}>
              <option value="">Pilih shift...</option>
              {shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.start_time}–{s.end_time})</option>)}
            </select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Berlaku Dari"><input className="input" type="date" required value={form.effective_from} onChange={(e) => setForm({ ...form, effective_from: e.target.value })} /></Field>
            <Field label="Berlaku Sampai (opsional)"><input className="input" type="date" value={form.effective_to} onChange={(e) => setForm({ ...form, effective_to: e.target.value })} /></Field>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setShowAssign(false)}>Batal</button>
            <button className="btn-primary" disabled={saving || !form.shift_id}>{saving ? "Menyimpan..." : "Tugaskan"}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
