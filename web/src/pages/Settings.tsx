/** Pengaturan sistem (FR-DSH-11, US-S02/S03). Hanya Super Admin yang dapat mengubah. */
import { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { navigate, useToast } from "../lib/router";
import { can, useAuth } from "../lib/auth";
import { Card, Field, Modal, PageHeader, Spinner } from "../components/ui";
import { fmtDateTime } from "../lib/format";

type SettingItem = { key: string; value: string; updated_at: string };
type FieldDef = {
  key: string; label: string; type: "number" | "text" | "select";
  options?: { value: string; label: string }[]; hint?: string;
};
type Group = { title: string; description?: string; fields: FieldDef[] };

const GROUPS: Group[] = [
  {
    title: "Pengenalan Wajah & Liveness",
    description: "Ambang batas cosine similarity dan verifikasi keaslian wajah.",
    fields: [
      { key: "match_threshold_cosine", label: "Threshold Match (cosine)", type: "number", hint: "Di atas nilai ini dianggap cocok." },
      { key: "gray_zone_low_cosine", label: "Batas Bawah Zona Abu-abu", type: "number", hint: "Di bawah nilai ini langsung ditolak." },
      { key: "duplicate_threshold_cosine", label: "Threshold Duplikat Enrollment", type: "number" },
      { key: "liveness_threshold", label: "Threshold Liveness", type: "number" },
      {
        key: "liveness_mode", label: "Mode Liveness", type: "select",
        options: [{ value: "passive", label: "Passive" }, { value: "passive+active", label: "Passive + Active" }],
      },
      {
        key: "liveness_action", label: "Aksi Liveness", type: "select",
        options: [
          { value: "smile", label: "Tersenyum (paling mudah)" },
          { value: "blink", label: "Berkedip" },
          { value: "mouth_open", label: "Buka mulut" },
          { value: "auto", label: "Otomatis (salah satu)" },
        ],
      },
      {
        key: "require_liveness_challenge", label: "Tantangan Liveness dari Server", type: "select",
        options: [{ value: "1", label: "Wajib" }, { value: "0", label: "Tidak wajib" }],
        hint: "Wajib: setiap scan mobile memakai token tantangan sekali pakai (anti replay).",
      },
      {
        key: "require_liveness_evidence", label: "Bukti Frame Wajah", type: "select",
        options: [{ value: "1", label: "Wajib" }, { value: "0", label: "Tidak wajib" }],
        hint: "Wajib: scan mobile menyimpan 1 frame bukti untuk audit/sampling HRD.",
      },
    ],
  },
  {
    title: "Geofence & Lokasi",
    fields: [
      { key: "gps_max_accuracy_m", label: "Akurasi GPS Maksimum (m)", type: "number" },
      { key: "gps_max_speed_mps", label: "Kecepatan Maksimum (m/detik)", type: "number" },
    ],
  },
  {
    title: "Absensi",
    fields: [
      { key: "duplicate_window_min", label: "Jendela Anti Duplikat (menit)", type: "number" },
      { key: "failed_attempt_lock", label: "Batas Percobaan Gagal", type: "number" },
      { key: "failed_attempt_lock_min", label: "Durasi Kunci (menit)", type: "number" },
      { key: "overtime_min_minutes", label: "Minimum Lembur (menit)", type: "number" },
      {
        key: "allow_attendance_reset", label: "Hapus Presensi (mode uji)", type: "select",
        options: [{ value: "0", label: "Nonaktif (disarankan)" }, { value: "1", label: "Aktif" }],
        hint: "Khusus pengujian. Saat aktif, karyawan dapat menghapus presensi hari ini sendiri. Biarkan nonaktif untuk produksi.",
      },
      {
        key: "kiosk_gray_zone_action", label: "Aksi Zona Abu-abu Kiosk", type: "select",
        options: [{ value: "rescan", label: "Scan Ulang" }, { value: "pin", label: "Minta PIN" }],
      },
    ],
  },
  {
    title: "Offline & Sinkronisasi",
    fields: [
      { key: "clock_drift_reject_min", label: "Tolak Drift Jam (menit)", type: "number" },
      { key: "offline_max_age_hours", label: "Umur Maksimum Data Offline (jam)", type: "number" },
      { key: "sync_batch_max", label: "Maksimum Batch Sinkronisasi", type: "number" },
    ],
  },
  {
    title: "Retensi & Privasi",
    fields: [
      { key: "retention_scan_evidence_days", label: "Retensi Bukti Scan (hari)", type: "number" },
      { key: "retention_template_resign_days", label: "Retensi Template Setelah Resign (hari)", type: "number" },
      { key: "backup_retention_days", label: "Retensi Backup Database (hari)", type: "number" },
      { key: "consent_document_version", label: "Versi Dokumen Consent", type: "text" },
    ],
  },
  {
    title: "Keamanan Akun",
    description: "Kebijakan login dan kunci akun.",
    fields: [
      { key: "login_max_failures", label: "Batas Gagal Login per Akun", type: "number", hint: "Setelah N kali gagal, akun dikunci sementara." },
      { key: "login_lock_minutes", label: "Durasi Kunci Login (menit)", type: "number" },
    ],
  },
  {
    title: "Cuti & Umum",
    fields: [
      { key: "leave_annual_quota", label: "Kuota Cuti Tahunan (hari)", type: "number" },
      { key: "company_name", label: "Nama Perusahaan", type: "text" },
      { key: "company_address", label: "Alamat Perusahaan (kop surat)", type: "text" },
      { key: "public_url", label: "URL Publik Aplikasi", type: "text", hint: "Dipakai di QR surat, cth: https://absensi.perusahaan.co.id" },
      { key: "company_code", label: "Kode Perusahaan (nomor surat)", type: "text", hint: "Contoh: AKG → IZN/AKG/2026/000001" },
      { key: "company_timezone", label: "Timezone Perusahaan", type: "text" },
      { key: "export_async_row_threshold", label: "Batas Baris Export Async", type: "number" },
      { key: "liveness_second_opinion_rate", label: "Rasio Second Opinion Liveness", type: "number" },
    ],
  },
];

export function SettingsPage() {
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const editable = can(user, "superadmin");

  const [values, setValues] = useState<Record<string, string>>({});
  const [initial, setInitial] = useState<Record<string, string>>({});
  const [defaults, setDefaults] = useState<Record<string, string>>({});
  const [updatedAt, setUpdatedAt] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");
  const [resetReseed, setResetReseed] = useState(true);
  const [resetBusy, setResetBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<{ items: SettingItem[]; defaults: Record<string, string> }>("/api/settings");
      const itemsMap: Record<string, string> = {};
      const dates: Record<string, string> = {};
      for (const it of data.items) {
        itemsMap[it.key] = it.value;
        dates[it.key] = it.updated_at;
      }
      const merged: Record<string, string> = {};
      for (const g of GROUPS) for (const f of g.fields) merged[f.key] = itemsMap[f.key] ?? data.defaults[f.key] ?? "";
      setValues(merged);
      setInitial(merged);
      setDefaults(data.defaults ?? {});
      setUpdatedAt(dates);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const changes = Object.keys(values).filter((k) => values[k] !== initial[k]);

  const save = async () => {
    if (!changes.length) {
      toast("Tidak ada perubahan untuk disimpan.", "info");
      return;
    }
    setSaving(true);
    try {
      const body: Record<string, string> = {};
      for (const k of changes) body[k] = values[k];
      const data = await api<{ updated: number }>("/api/settings", { method: "PUT", body });
      toast(`${data.updated} pengaturan disimpan.`, "success");
      setInitial(values);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setSaving(false);
    }
  };

  const doReset = async () => {
    setResetBusy(true);
    try {
      const data = await api<{ mode: string; message: string }>("/api/admin/reset-data", {
        body: { password: resetPassword, confirm: resetConfirm, reseed: resetReseed },
      });
      toast(data.message, "success");
      setResetOpen(false);
      setTimeout(async () => { await logout(); navigate("/login", true); }, 1500);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Pengaturan Sistem"
        subtitle="Konfigurasi ambang batas, geofence, retensi, dan operasional absensi."
        actions={editable ? (
          <button className="btn-primary" onClick={save} disabled={saving || !changes.length}>
            {saving ? "Menyimpan..." : `Simpan${changes.length ? ` (${changes.length})` : ""}`}
          </button>
        ) : undefined}
      />

      {!editable && (
        <div className="mb-4 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-700">
          Hanya Super Admin yang dapat mengubah konfigurasi. Anda dapat melihat nilai saat ini.
        </div>
      )}

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {loading ? (
        <Card className="card-pad"><Spinner label="Memuat pengaturan..." /></Card>
      ) : (
        <div className="space-y-4">
          {GROUPS.map((group) => (
            <Card key={group.title} className="card-pad">
              <h2 className="font-semibold text-slate-800">{group.title}</h2>
              {group.description && <p className="mt-0.5 text-xs text-slate-500">{group.description}</p>}
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {group.fields.map((f) => (
                  <Field
                    key={f.key}
                    label={f.label}
                    hint={[
                      defaults[f.key] != null ? `Default: ${defaults[f.key]}` : "",
                      updatedAt[f.key] ? `Diubah: ${fmtDateTime(updatedAt[f.key])}` : "",
                      f.hint ?? "",
                    ].filter(Boolean).join(" · ") || undefined}
                  >
                    {f.type === "select" ? (
                      <select
                        className="input"
                        disabled={!editable}
                        value={values[f.key] ?? ""}
                        onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                      >
                        {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    ) : (
                      <input
                        className="input"
                        type={f.type === "number" ? "number" : "text"}
                        step={f.type === "number" ? "any" : undefined}
                        disabled={!editable}
                        value={values[f.key] ?? ""}
                        onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                      />
                    )}
                  </Field>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
      {editable && (
        <Card className="card-pad mt-4 !border-red-200">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-semibold text-red-700">Zona Berbahaya</h2>
              <p className="mt-1 max-w-2xl text-sm text-slate-600">
                Reset seluruh data aplikasi: karyawan, absensi, template wajah, perangkat kiosk, izin/cuti, laporan, dan pengaturan.
                <b> Audit log dipertahankan</b> sebagai jejak kepatuhan. Tindakan ini tidak dapat dibatalkan.
              </p>
            </div>
            <button className="btn-danger" onClick={() => { setResetOpen(true); setResetPassword(""); setResetConfirm(""); setResetReseed(true); }}>
              Reset Semua Data
            </button>
          </div>
        </Card>
      )}

      <Modal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="⚠️ Reset Semua Data"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setResetOpen(false)}>Batal</button>
            <button
              className="btn-danger"
              disabled={resetBusy || resetConfirm.trim().toUpperCase() !== "HAPUS SEMUA DATA" || !resetPassword}
              onClick={doReset}
            >
              {resetBusy ? "Mereset..." : "Ya, Reset Semua Data"}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
            Semua data berikut akan <b>dihapus permanen</b>: karyawan & akun, riwayat absensi, log scan, template wajah & consent,
            perangkat kiosk, shift, lokasi, izin/cuti, notifikasi, export, dan pengaturan (kembali ke default).
            Audit log tetap disimpan. Anda akan keluar otomatis setelah proses selesai.
          </div>

          <Field label="Mode Reset">
            <div className="space-y-2">
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
                <input type="radio" className="mt-0.5" checked={resetReseed} onChange={() => setResetReseed(true)} />
                <span className="text-sm">
                  <b>Isi ulang dengan data demo</b>
                  <span className="block text-xs text-slate-500">16 karyawan contoh, shift, lokasi, riwayat absensi. Login: superadmin@demo.local / demo1234.</span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
                <input type="radio" className="mt-0.5" checked={!resetReseed} onChange={() => setResetReseed(false)} />
                <span className="text-sm">
                  <b>Kosongkan tanpa data demo</b>
                  <span className="block text-xs text-slate-500">Mulai dari nol untuk go-live. Akun Super Admin Anda dipertahankan agar tidak terkunci.</span>
                </span>
              </label>
            </div>
          </Field>

          <Field label='Ketik "HAPUS SEMUA DATA" untuk konfirmasi'>
            <input className="input font-mono" value={resetConfirm} onChange={(e) => setResetConfirm(e.target.value)} placeholder="HAPUS SEMUA DATA" />
          </Field>

          <Field label="Password akun Anda" hint="Diperlukan untuk memverifikasi identitas Super Admin.">
            <input type="password" className="input" value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} placeholder="••••••••" />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
