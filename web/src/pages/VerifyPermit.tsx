/** Halaman verifikasi publik surat digital (dari QR/kode). */
import { useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { Card, Spinner } from "../components/ui";
import { fmtDate } from "../lib/format";

export function VerifyPermitPage({ code }: { code: string }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api<any>(`/api/permits/verify/${encodeURIComponent(code)}`)
      .then(setData)
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [code]);

  const p = data?.permit;
  const valid = !!p?.valid;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md">
        <div className="mb-4 text-center">
          <div className="text-lg font-bold text-slate-900">Presensi Face ID</div>
          <div className="text-xs text-slate-500">PT Amarilys Karisma Gemilang</div>
        </div>
        {loading ? (
          <Card className="card-pad"><Spinner label="Memeriksa surat..." /></Card>
        ) : error || !p ? (
          <Card className="card-pad text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-red-600">
              <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" /></svg>
            </div>
            <div className="mt-3 text-lg font-bold text-slate-900">Surat tidak ditemukan</div>
            <p className="mt-1 text-sm text-slate-500">{error || "Kode tidak terdaftar."}</p>
          </Card>
        ) : (
          <Card className="card-pad">
            <div className={`rounded-xl p-4 text-center ${valid ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>
              <div className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full ${valid ? "bg-emerald-100 text-emerald-600" : "bg-red-100 text-red-600"}`}>
                {valid ? (
                  <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                ) : (
                  <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" /></svg>
                )}
              </div>
              <div className="mt-2 text-lg font-bold">{valid ? "SURAT VALID" : "SURAT TIDAK BERLAKU"}</div>
              <div className="text-xs">{p.reason}</div>
            </div>

            <div className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between gap-3"><span className="text-slate-500">Kode</span><span className="font-mono font-semibold">{p.code}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-500">Jenis</span><span className="font-medium">{p.type_label}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-500">Nama</span><span className="font-medium">{p.name}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-500">Berlaku</span><span className="font-medium">{fmtDate(p.valid_from)} – {fmtDate(p.valid_to)}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-500">Diterbitkan</span><span className="font-medium">{fmtDate(p.issued_at)}</span></div>
            </div>

            <div className="mt-4 border-t border-slate-100 pt-3 text-center text-[11px] text-slate-400">
              Halaman ini hanya menampilkan data minimum. Untuk pemeriksaan gate, Security login ke aplikasi.
            </div>
          </Card>
        )}
        <div className="mt-4 text-center text-xs">
          <a className="link" href="#/">Kembali ke aplikasi</a>
        </div>
      </div>
    </div>
  );
}
