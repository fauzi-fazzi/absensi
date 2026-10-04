/** Profil & keamanan akun: ganti password, MFA, status enrollment. */
import React, { useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useToast } from "../lib/router";
import { useAuth } from "../lib/auth";
import { Avatar, Badge, Card, Field, PageHeader, Spinner } from "../components/ui";
import { fmtDate } from "../lib/format";

export function ProfilePage() {
  const { user, reload } = useAuth();
  const { toast } = useToast();
  const [profile, setProfile] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [pw, setPw] = useState({ current_password: "", new_password: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [mfa, setMfa] = useState<{ secret?: string; otpauth_url?: string } | null>(null);
  const [mfaCode, setMfaCode] = useState("");

  useEffect(() => {
    api<any>("/api/me/profile").then(setProfile).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.new_password !== pw.confirm) { toast("Konfirmasi password tidak sama", "error"); return; }
    setBusy(true);
    try {
      await api("/api/auth/password", { body: { current_password: pw.current_password, new_password: pw.new_password } });
      toast("Password diperbarui. Silakan login ulang.", "success");
      setPw({ current_password: "", new_password: "", confirm: "" });
    } catch (e) { toast(errMsg(e), "error"); } finally { setBusy(false); }
  };

  const setupMfa = async () => {
    try { const d = await api<any>("/api/auth/mfa/setup", { body: {} }); setMfa(d); }
    catch (e) { toast(errMsg(e), "error"); }
  };
  const enableMfa = async () => {
    try { await api("/api/auth/mfa/enable", { body: { code: mfaCode } }); toast("MFA aktif", "success"); setMfa(null); setMfaCode(""); reload(); }
    catch (e) { toast(errMsg(e), "error"); }
  };
  const disableMfa = async () => {
    try { await api("/api/auth/mfa/disable", { body: { code: mfaCode } }); toast("MFA dinonaktifkan", "success"); setMfaCode(""); reload(); }
    catch (e) { toast(errMsg(e), "error"); }
  };

  if (loading) return <Spinner />;

  return (
    <div>
      <PageHeader title="Profil & Keamanan" subtitle="Kelola akun, password, dan verifikasi dua langkah" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="card-pad">
          <div className="flex items-center gap-4">
            <Avatar name={user?.employee_name ?? user?.email} src={user?.photo_url} size={64} />
            <div>
              <div className="text-lg font-bold text-slate-900">{user?.employee_name ?? "-"}</div>
              <div className="text-sm text-slate-500">{user?.email}</div>
              <div className="mt-1 flex items-center gap-2">
                <Badge className="bg-brand-100 text-brand-700">{user?.role}</Badge>
                <Badge className={profile?.consent ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}>
                  {profile?.consent ? "Wajah terdaftar" : "Wajah belum terdaftar"}
                </Badge>
              </div>
            </div>
          </div>
          <dl className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">NIP</dt><dd className="font-medium">{profile?.employee?.nip ?? "-"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Departemen</dt><dd className="font-medium">{profile?.employee?.department_name ?? "-"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Jabatan</dt><dd className="font-medium">{profile?.employee?.position ?? "-"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Bergabung</dt><dd className="font-medium">{fmtDate(profile?.employee?.join_date)}</dd></div>
            {profile?.leave && <div className="flex justify-between"><dt className="text-slate-500">Sisa cuti</dt><dd className="font-medium">{profile.leave.remaining} hari</dd></div>}
          </dl>
          {!profile?.consent && (
            <a href="#/attend" className="btn-primary mt-4 w-full">Daftarkan Wajah Sekarang</a>
          )}
        </Card>

        <Card className="card-pad">
          <h3 className="font-semibold text-slate-900">Ganti Password</h3>
          <form onSubmit={changePassword} className="mt-4 space-y-3">
            <Field label="Password Saat Ini">
              <input type="password" required className="input" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} />
            </Field>
            <Field label="Password Baru" hint="Minimal 8 karakter">
              <input type="password" required minLength={8} className="input" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />
            </Field>
            <Field label="Ulangi Password Baru">
              <input type="password" required className="input" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
            </Field>
            <button className="btn-primary" disabled={busy}>{busy ? "Menyimpan..." : "Simpan Password"}</button>
          </form>
        </Card>

        <Card className="card-pad">
          <h3 className="font-semibold text-slate-900">Verifikasi Dua Langkah (MFA)</h3>
          <p className="mt-1 text-sm text-slate-500">
            Wajib untuk HRD/Admin dan Super Admin sesuai kebijakan keamanan. Gunakan aplikasi authenticator (Google Authenticator, Authy, dsb).
          </p>
          {user?.mfa_enabled ? (
            <div className="mt-4 space-y-3">
              <Badge className="bg-emerald-100 text-emerald-700">MFA Aktif</Badge>
              <Field label="Masukkan kode 6 digit untuk menonaktifkan">
                <input className="input tracking-[0.3em]" maxLength={6} inputMode="numeric" value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} />
              </Field>
              <button className="btn-danger" onClick={disableMfa}>Nonaktifkan MFA</button>
            </div>
          ) : mfa ? (
            <div className="mt-4 space-y-3">
              <div className="rounded-lg bg-slate-50 p-3 text-sm">
                <div className="text-slate-500">Scan QR di aplikasi authenticator, atau masukkan secret berikut:</div>
                <div className="mt-1 break-all font-mono text-xs font-semibold text-slate-800">{mfa.secret}</div>
              </div>
              <Field label="Kode Verifikasi">
                <input className="input tracking-[0.3em]" maxLength={6} inputMode="numeric" value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} />
              </Field>
              <button className="btn-primary" onClick={enableMfa}>Aktifkan MFA</button>
            </div>
          ) : (
            <button className="btn-secondary mt-4" onClick={setupMfa}>Mulai Setup MFA</button>
          )}
        </Card>
      </div>
    </div>
  );
}
