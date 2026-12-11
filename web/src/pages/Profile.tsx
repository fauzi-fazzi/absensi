/** Profil karyawan: data pribadi, foto, dan ganti password. */
import React, { useEffect, useRef, useState } from "react";
import { api, errMsg, ROLE_LABEL } from "../lib/api";
import { useToast } from "../lib/router";
import { useAuth } from "../lib/auth";
import { Avatar, Badge, Card, Field, PageHeader, Spinner } from "../components/ui";
import { PasswordInput } from "../components/PasswordInput";
import { fmtDate } from "../lib/format";

export function ProfilePage() {
  const { user, reload } = useAuth();
  const { toast } = useToast();
  const [profile, setProfile] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", phone: "" });
  const [pw, setPw] = useState({ current_password: "", new_password: "", confirm: "" });
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = () => {
    setLoading(true);
    api<any>("/api/me/profile").then((p) => {
      setProfile(p);
      setForm({ name: p.employee?.name ?? "", email: p.employee?.email ?? "", phone: p.employee?.phone ?? "" });
    }).catch(() => {}).finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/api/me/profile", { method: "PUT", body: { name: form.name, email: form.email, phone: form.phone } });
      toast("Profil diperbarui.", "success");
      await reload();
      load();
    } catch (err) { toast(errMsg(err), "error"); }
    finally { setBusy(false); }
  };

  const onPhoto = (file?: File) => {
    if (!file) return;
    if (file.size > 1.5 * 1024 * 1024) { toast("Ukuran foto maksimal 1,5 MB.", "error"); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await api("/api/me/profile", { method: "PUT", body: { photo: String(reader.result) } });
        toast("Foto profil diperbarui.", "success");
        await reload();
        load();
      } catch (err) { toast(errMsg(err), "error"); }
    };
    reader.readAsDataURL(file);
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.new_password !== pw.confirm) { toast("Konfirmasi password tidak sama", "error"); return; }
    setBusy(true);
    try {
      await api("/api/auth/password", { body: { current_password: pw.current_password, new_password: pw.new_password } });
      toast("Password diperbarui. Silakan login ulang.", "success");
      setPw({ current_password: "", new_password: "", confirm: "" });
    } catch (err) { toast(errMsg(err), "error"); } finally { setBusy(false); }
  };

  if (loading) return <Spinner />;

  return (
    <div>
      <PageHeader title="Profil Saya" subtitle="Kelola data pribadi, foto, dan password akun" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="card-pad">
          <div className="flex items-center gap-4">
            <Avatar name={user?.employee_name ?? user?.email} src={profile?.employee?.photo_url} size={64} />
            <div>
              <div className="text-lg font-bold text-slate-900">{profile?.employee?.name ?? "-"}</div>
              <div className="text-sm text-slate-500">{profile?.employee?.email ?? user?.email}</div>
              <div className="mt-1 flex items-center gap-2">
                <Badge className="bg-brand-100 text-brand-700">{ROLE_LABEL[user?.role ?? ""] ?? user?.role}</Badge>
                <Badge className={profile?.consent ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}>
                  {profile?.consent ? "Wajah terdaftar" : "Wajah belum terdaftar"}
                </Badge>
              </div>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <button className="btn-secondary !py-1.5 !text-xs" onClick={() => fileRef.current?.click()}>Ubah Foto</button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => onPhoto(e.target.files?.[0])} />
            {!profile?.consent && <a href="#/attend" className="btn-primary !py-1.5 !text-xs">Daftarkan Wajah</a>}
          </div>
          <dl className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">NIP</dt><dd className="font-medium">{profile?.employee?.nip ?? "-"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Departemen</dt><dd className="font-medium">{profile?.employee?.department_name ?? "-"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Jabatan</dt><dd className="font-medium">{profile?.employee?.position ?? "-"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Bergabung</dt><dd className="font-medium">{fmtDate(profile?.employee?.join_date)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Sisa cuti</dt><dd className="font-medium">{profile?.leave?.remaining ?? 0} hari</dd></div>
          </dl>
        </Card>

        <Card className="card-pad lg:col-span-2">
          <h3 className="font-semibold text-slate-900">Data Pribadi</h3>
          <form onSubmit={saveProfile} className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label="Nama Lengkap">
              <input className="input" required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Email">
              <input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Nomor Telepon">
              <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="0812..." />
            </Field>
            <div className="flex items-end">
              <button className="btn-primary w-full" disabled={busy}>{busy ? "Menyimpan..." : "Simpan Profil"}</button>
            </div>
          </form>

          <h3 className="mt-6 border-t border-slate-100 pt-4 font-semibold text-slate-900">Ganti Password</h3>
          <form onSubmit={changePassword} className="mt-4 grid gap-3 sm:grid-cols-3">
            <Field label="Password Saat Ini">
              <PasswordInput value={pw.current_password} onChange={(v) => setPw({ ...pw, current_password: v })} required />
            </Field>
            <Field label="Password Baru" hint="Minimal 8 karakter">
              <PasswordInput value={pw.new_password} onChange={(v) => setPw({ ...pw, new_password: v })} required minLength={8} />
            </Field>
            <Field label="Ulangi Password Baru">
              <PasswordInput value={pw.confirm} onChange={(v) => setPw({ ...pw, confirm: v })} required minLength={8} />
            </Field>
            <div className="sm:col-span-3">
              <button className="btn-primary" disabled={busy}>{busy ? "Menyimpan..." : "Simpan Password"}</button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
