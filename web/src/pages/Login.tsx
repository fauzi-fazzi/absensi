/** Halaman login + info akun demo. */
import React, { useState } from "react";
import { api, errMsg, type User } from "../lib/api";
import { useAuth } from "../lib/auth";
import { navigate } from "../lib/router";

const DEMO_ACCOUNTS = [
  { email: "superadmin@demo.local", label: "Super Admin (IT)" },
  { email: "sari@demo.local", label: "HRD/Admin" },
  { email: "andi@demo.local", label: "Manager Produksi" },
  { email: "rina@demo.local", label: "Karyawan" },
];

export function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfa, setMfa] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const user = await login(email, password, mfaRequired ? mfa : undefined);
      navigate(user.role === "employee" ? "/attend" : "/");
    } catch (err: any) {
      if (err?.code === "mfa_required") { setMfaRequired(true); setError("Masukkan kode MFA dari aplikasi authenticator Anda."); }
      else setError(errMsg(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen">
      <div className="hidden w-1/2 flex-col justify-between bg-slate-900 p-10 text-white lg:flex">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-600">
            <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M9 12h6" /></svg>
          </div>
          <div>
            <div className="text-xl font-bold">FaceAttend</div>
            <div className="text-xs text-slate-400">Aplikasi Absensi Berbasis Scan Wajah</div>
          </div>
        </div>
        <div>
          <h1 className="max-w-md text-3xl font-bold leading-snug">Absensi cepat, anti titip absen, tetap jalan tanpa internet.</h1>
          <ul className="mt-6 space-y-2.5 text-sm text-slate-300">
            <li>• Pengenalan wajah on-device dengan liveness detection</li>
            <li>• Kiosk offline dengan sinkronisasi otomatis & idempoten</li>
            <li>• Geofencing, shift lintas hari, dan rekap siap-payroll</li>
            <li>• Template biometrik terenkripsi, sesuai UU PDP</li>
          </ul>
        </div>
        <div className="text-xs text-slate-500">© 2026 FaceAttend — demo internal</div>
      </div>

      <div className="flex w-full items-center justify-center bg-slate-100 p-6 lg:w-1/2">
        <div className="w-full max-w-md">
          <div className="mb-6 text-center lg:hidden">
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-white">
              <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M9 12h6" /></svg>
            </div>
            <div className="text-lg font-bold text-slate-900">FaceAttend</div>
          </div>
          <div className="card card-pad sm:!p-8">
            <h2 className="text-lg font-bold text-slate-900">Masuk ke akun Anda</h2>
            <p className="mt-0.5 text-sm text-slate-500">Gunakan email kantor dan password Anda.</p>
            <form onSubmit={submit} className="mt-5 space-y-4">
              <div>
                <label className="label">Email</label>
                <input className="input" type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nama@perusahaan.co.id" />
              </div>
              <div>
                <label className="label">Password</label>
                <input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
              </div>
              {mfaRequired && (
                <div>
                  <label className="label">Kode MFA (6 digit)</label>
                  <input className="input tracking-[0.4em]" inputMode="numeric" maxLength={6} value={mfa} onChange={(e) => setMfa(e.target.value)} placeholder="000000" />
                </div>
              )}
              {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
              <button className="btn-primary w-full" disabled={loading}>{loading ? "Memproses..." : "Masuk"}</button>
            </form>
            <div className="mt-6 border-t border-dashed border-slate-200 pt-4">
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">Akun demo (password: demo1234)</div>
              <div className="grid grid-cols-2 gap-2">
                {DEMO_ACCOUNTS.map((a) => (
                  <button key={a.email} type="button" onClick={() => { setEmail(a.email); setPassword("demo1234"); }}
                    className="rounded-lg border border-slate-200 px-2.5 py-2 text-left text-xs hover:border-brand-300 hover:bg-brand-50">
                    <div className="font-semibold text-slate-700">{a.label}</div>
                    <div className="truncate text-slate-400">{a.email}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
          <p className="mt-4 text-center text-xs text-slate-400">
            Kiosk perangkat? <a className="link" href="#/kiosk">Buka mode kiosk</a>
          </p>
        </div>
      </div>
    </div>
  );
}
