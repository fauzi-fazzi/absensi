/**
 * Enrollment wajah terpandu: consent -> 5 pose berkualitas + liveness -> submit (FR-ENR).
 * Mendukung mode mandiri (self=1) dan pengelolaan oleh Super Admin (?employee=ID).
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useRoute, useToast } from "../lib/router";
import { CameraView, useFaceCamera } from "../lib/useFaceCamera";
import { EmptyState, Badge, Card, PageHeader, ProgressBar, Spinner } from "../components/ui";
import { passiveLivenessScore, yawRatio, type FaceSample, type QualityResult } from "../lib/face";
import { canvasToDataUrl } from "../lib/image";

type Step = "loading" | "pick" | "consent" | "capture" | "review" | "held" | "done" | "error";

const POSES = [
  { key: "frontal", label: "Hadap lurus ke kamera", hint: "Tatap kamera dengan wajah lurus", check: (y: number, p: number) => Math.abs(y) < 0.09 && p > 0.2 && p < 0.7 },
  { key: "left", label: "Tengok ke kiri", hint: "Putar kepala perlahan ke kiri sampai bingkai hijau", check: (y: number) => y < -0.11 },
  { key: "right", label: "Tengok ke kanan", hint: "Putar kepala perlahan ke kanan sampai bingkai hijau", check: (y: number) => y > 0.11 },
  { key: "up", label: "Angkat sedikit wajah", hint: "Lihat sedikit ke atas", check: (_y: number, p: number) => p < 0.3 },
  { key: "down", label: "Turunkan sedikit wajah", hint: "Lihat sedikit ke bawah", check: (_y: number, p: number) => p > 0.65 },
];

function pitchRatio(sample: FaceSample): number {
  const lm = sample.landmarkPositions;
  const eyeL = lm.slice(36, 42).reduce((a, p) => ({ x: a.x + p.x / 6, y: a.y + p.y / 6 }), { x: 0, y: 0 });
  const eyeR = lm.slice(42, 48).reduce((a, p) => ({ x: a.x + p.x / 6, y: a.y + p.y / 6 }), { x: 0, y: 0 });
  const nose = lm[30];
  const inter = Math.max(1, Math.hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y));
  return (nose.y - (eyeL.y + eyeR.y) / 2) / inter;
}

export function EnrollmentPage() {
  const { user } = useAuth();
  const { query } = useRoute();
  const { toast } = useToast();
  const isSuper = user?.role === "superadmin";
  // Hanya Super Admin yang boleh memilih karyawan lain; peran lain self-enrollment.
  const isSelf = !isSuper || query.get("self") === "1" || !user;
  const paramId = isSuper ? Number(query.get("employee")) || null : null;
  const targetId = isSelf ? user?.employee_id ?? null : paramId;

  const [step, setStep] = useState<Step>("loading");
  const [doc, setDoc] = useState<any>(null);
  const [status, setStatus] = useState<any>(null);
  const [agreed, setAgreed] = useState(false);
  const [frames, setFrames] = useState<{ pose: string; label: string; embedding: number[]; quality: number }[]>([]);
  const [activePose, setActivePose] = useState(0);
  const [normalizedEmbedding, setNormalizedEmbedding] = useState<number[] | null>(null);
  const [quality, setQuality] = useState(0);
  const [live, setLive] = useState(0);
  const [msg, setMsg] = useState("Posisikan wajah di dalam bingkai");
  const [tone, setTone] = useState<"neutral" | "ok" | "fail" | "warn">("neutral");
  const [profilePhoto, setProfilePhoto] = useState<string | null>(null);
  const [photoConsent, setPhotoConsent] = useState(false);
  const [reviewThumb, setReviewThumb] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const bufferRef = useRef<{ sample: FaceSample; time: number }[]>([]);
  const stableRef = useRef(0);
  const thumbRef = useRef<string | null>(null);
  const framesRef = useRef(frames);
  framesRef.current = frames;
  const poseRef = useRef(activePose);
  poseRef.current = activePose;
  const stepRef = useRef(step);
  stepRef.current = step;

  const load = useCallback(async () => {
    if (!targetId) {
      if (user && user.role !== "employee") { setStep("pick"); return; }
      setError("Tidak ada karyawan yang dipilih."); setStep("error"); return;
    }
    try {
      const [d, s] = await Promise.all([
        api<any>("/api/enrollment/consent-document"),
        api<any>(`/api/enrollment/status/${targetId}`),
      ]);
      setDoc(d.document);
      setStatus(s);
      if (!s.consent && isSelf && user?.employee_id === targetId) setStep("consent");
      else if (!s.consent) setStep("consent");
      else setStep("capture");
      setMsg(POSES[0].hint);
    } catch (e: any) {
      // 401 bukan berarti wajah belum terdaftar — sesi perlu dimuat ulang.
      setError(e?.status === 401 ? "Sesi Anda berakhir. Silakan masuk kembali." : errMsg(e));
      setStep("error");
    }
  }, [targetId, isSelf, user?.employee_id]);

  useEffect(() => { load(); }, [load]);

  const onSample = useCallback((sample: FaceSample, q: QualityResult) => {
    if (stepRef.current !== "capture") return;
    setQuality(q.score);

    if (q.score < 45 || q.issues.filter((i) => !i.includes("Posisikan wajah") && !i.includes("Hadapkan")).length > 1) {
      stableRef.current = 0;
      setTone("warn");
      setMsg(q.issues[0] ?? "Posisikan wajah dengan jelas");
      return;
    }
    bufferRef.current.push({ sample, time: sample.time });
    if (bufferRef.current.length > 12) bufferRef.current.shift();
    const passive = passiveLivenessScore(bufferRef.current, videoRef.current!);
    setLive(passive.score);
    if (bufferRef.current.length < 6) { setMsg("Tahan posisi..."); setTone("neutral"); return; }

    const pose = POSES[poseRef.current];
    const yaw = yawRatio(sample);
    const pitch = pitchRatio(sample);
    if (!pose.check(yaw, pitch)) {
      stableRef.current = 0;
      setTone("warn");
      setMsg(pose.hint);
      return;
    }
    if (passive.score < 0.45) {
      stableRef.current = 0;
      setTone("fail");
      setMsg("Verifikasi keaslian gagal — pastikan wajah asli & pencahayaan cukup");
      return;
    }
    stableRef.current++;
    setTone("ok");
    setMsg(`Bagus! Tahan... (${stableRef.current}/3)`);
    if (stableRef.current < 3) return;

    // Ambil frame
    stableRef.current = 0;
    bufferRef.current = [];
    // Simpan foto referensi kecil dari frame frontal (untuk verifikasi HRD & review duplikat)
    if (pose.key === "frontal" && !thumbRef.current) {
      const video = videoRef.current;
      if (video?.videoWidth) {
        const c = document.createElement("canvas");
        c.width = 240; c.height = 240;
        const ctx = c.getContext("2d");
        if (ctx) {
          const s = Math.min(video.videoWidth, video.videoHeight);
          ctx.drawImage(video, (video.videoWidth - s) / 2, (video.videoHeight - s) / 2, s, s, 0, 0, 240, 240);
          const url = canvasToDataUrl(c, 0.82);
          thumbRef.current = url;
          setReviewThumb(url);
        }
      }
    }
    const newFrames = [...framesRef.current, { pose: pose.key, label: pose.label, embedding: sample.descriptor, quality: q.score }];
    setFrames(newFrames);
    if (newFrames.length >= POSES.length) {
      setTone("neutral");
      setStep("review");
      setMsg("");
    } else {
      setActivePose(newFrames.length);
      const next = POSES[newFrames.length];
      setTone("ok");
      setMsg(`Terekam (${newFrames.length}/${POSES.length}). Lanjut: ${next.label}`);
      beep();
    }
  }, []);

  const { videoRef, engine, message: engineMessage, error: engineError } = useFaceCamera({ onSample, paused: step !== "capture" });
  React.useEffect(() => { (window as any).__enrollVideo = videoRef.current; }, [videoRef.current, engine]);

  const submitConsent = async (approved: boolean) => {
    setBusy(true);
    try {
      const res = await api<any>("/api/enrollment/consent", {
        body: { employee_id: targetId, document_version: doc.version, approved, device_info: navigator.userAgent.slice(0, 200) },
      });
      if (approved) { toast("Consent tersimpan", "success"); setStep("capture"); setMsg(POSES[0].hint); }
      else { toast(res.message ?? "Consent ditolak", "warning"); setError(res.message ?? "Enrollment dihentikan."); setStep("error"); }
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setBusy(false); }
  };

  const retake = () => {
    setFrames([]); setActivePose(0); stableRef.current = 0;
    setProfilePhoto(null);
    setStep("capture"); setMsg(POSES[0].hint); setTone("neutral");
  };

  const takeProfilePhoto = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = 320; canvas.height = 240;
    canvas.getContext("2d")?.drawImage(video, 0, 0, 320, 240);
    setProfilePhoto(canvasToDataUrl(canvas, 0.82));
  };

  const submit = async () => {
    if (frames.length < POSES.length) { toast("Lengkapi semua pose terlebih dahulu", "error"); return; }
    setBusy(true);
    try {
      const avg = frames.reduce((a, f) => a + f.quality, 0) / frames.length;
      const res = await api<any>("/api/enrollment/templates", {
        body: {
          employee_id: targetId,
          embeddings: frames.map((f) => ({ embedding: f.embedding, quality: f.quality, pose: f.pose })),
          model_version: "faceapi-128d-v1",
          quality_score: avg,
          profile_photo: profilePhoto,
          photo_consent: profilePhoto ? photoConsent : false,
          review_thumb: reviewThumb,
        },
      });
      setResult(res);
      setStep(res.status === "held" ? "held" : "done");
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setBusy(false); }
  };

  if (step === "loading") return <Spinner label="Memuat data enrollment..." />;
  if (step === "pick") return <EmployeePicker />;
  if (step === "error") {
    return <Card><EmptyState title="Enrollment tidak dapat dilanjutkan" description={error} action={<a className="btn-primary mt-2" href="#/attend">Kembali</a>} /></Card>;
  }
  if (!targetId) {
    return <Card><EmptyState title="Pilih karyawan" description="Buka halaman ini dari detail karyawan (?employee=ID) atau dari Absen Saya untuk self-enrollment." /></Card>;
  }

  const progress = (frames.length / POSES.length) * 100;

  return (
    <div>
      <PageHeader
        title={isSelf ? "Daftarkan Wajah Saya" : `Enrollment Wajah — ${status?.employee?.name ?? ""}`}
        subtitle={<>Proses ini mengambil 5 frame berkualitas dari variasi pose. Template disimpan terenkripsi, bukan foto (FR-ENR-02/05).</>}
        actions={status?.employee?.enrollment_status === "enrolled" ? <Badge className="bg-emerald-100 text-emerald-700">Sudah Terdaftar</Badge> : <Badge className="bg-slate-100 text-slate-600">Belum Terdaftar</Badge>}
      />

      {step === "consent" && doc && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="card-pad lg:col-span-2">
            <h2 className="text-lg font-bold text-slate-900">{doc.title}</h2>
            <p className="text-xs text-slate-500">Versi {doc.version} · {doc.updated_at}</p>
            <ul className="mt-4 space-y-2.5 text-sm text-slate-600">
              {doc.summary.map((s: string, i: number) => (
                <li key={i} className="flex gap-2"><span className="mt-0.5 text-brand-500">•</span><span>{s}</span></li>
              ))}
            </ul>
            <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
              <div><b>Retensi:</b> {doc.retention}</div>
              <div className="mt-1"><b>Kontak:</b> {doc.contact}</div>
            </div>
            <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span className="text-sm text-slate-700">
                Saya <b>{status?.employee?.name}</b> menyetujui pemrosesan data biometrik wajah saya untuk keperluan absensi dan memahami hak saya sesuai UU PDP.
                Persetujuan ini dicatat dengan timestamp, versi dokumen, dan perangkat.
              </span>
            </label>
            <div className="mt-4 flex flex-wrap gap-2">
              <button className="btn-primary" disabled={!agreed || busy} onClick={() => submitConsent(true)}>Setujui & Mulai Enrollment</button>
              <button className="btn-secondary" disabled={busy} onClick={() => submitConsent(false)}>Tidak Setuju</button>
            </div>
          </Card>
          <Card className="card-pad">
            <h3 className="font-semibold text-slate-900">Alternatif Tanpa Wajah</h3>
            <p className="mt-2 text-sm text-slate-500">
              Menolak tidak memengaruhi status kepegawaian Anda. HRD akan menawarkan jalur absensi alternatif yang dikontrol
              (misalnya verifikasi oleh atasan atau PIN) sesuai kebijakan perusahaan — tanpa menurunkan standar keamanan umum.
            </p>
          </Card>
        </div>
      )}

      {step === "capture" && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <CameraView videoRef={videoRef} message={engine === "ready" ? msg : (engineError ?? engineMessage)} tone={tone} className="aspect-[3/4] w-full sm:aspect-[4/3]">
              <div className="absolute inset-x-0 bottom-0 space-y-2 bg-gradient-to-t from-slate-900/90 to-transparent p-4">
                <div className="flex items-center gap-3">
                  <span className="w-24 text-xs text-white/80">Pose {frames.length}/{POSES.length}</span>
                  <div className="flex-1"><ProgressBar value={progress} tone="emerald" track="dark" /></div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-24 text-xs text-white/80">Kualitas</span>
                  <div className="flex-1"><ProgressBar value={quality} tone={quality > 60 ? "emerald" : "amber"} track="dark" /></div>
                  <span className="w-8 text-right text-xs font-semibold text-white">{quality}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-24 text-xs text-white/80">Liveness</span>
                  <div className="flex-1"><ProgressBar value={live * 100} tone={live > 0.6 ? "emerald" : "amber"} track="dark" /></div>
                  <span className="w-8 text-right text-xs font-semibold text-white">{Math.round(live * 100)}</span>
                </div>
              </div>
            </CameraView>
          </div>
          <div className="space-y-4">
            <Card className="card-pad">
              <h3 className="font-semibold text-slate-900">Panduan Pose</h3>
              <div className="mt-3 space-y-2">
                {POSES.map((p, i) => (
                  <div key={p.key} className={`flex items-center gap-3 rounded-lg border p-2.5 text-sm ${i < frames.length ? "border-emerald-200 bg-emerald-50" : i === activePose ? "border-brand-300 bg-brand-50" : "border-slate-100"}`}>
                    <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${i < frames.length ? "bg-emerald-500 text-white" : i === activePose ? "bg-brand-600 text-white" : "bg-slate-200 text-slate-500"}`}>
                      {i < frames.length ? "✓" : i + 1}
                    </span>
                    <span className={i === activePose ? "font-medium text-brand-800" : "text-slate-600"}>{p.label}</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card className="card-pad text-xs text-slate-500">
              Pastikan pencahayaan cukup, lepas masker/topi, dan ikuti instruksi sampai bingkai berubah hijau. Frame otomatis terekam saat kualitas dan pose memenuhi syarat.
            </Card>
          </div>
        </div>
      )}

      {step === "review" && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="card-pad lg:col-span-2">
            <h3 className="font-semibold text-slate-900">Tinjau Hasil Pengambilan</h3>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {frames.map((f, i) => (
                <div key={i} className="rounded-lg border border-slate-200 p-2 text-center">
                  <div className="text-[11px] font-medium text-slate-600">{f.label}</div>
                  <Badge className={f.quality >= 70 ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}>Skor {Math.round(f.quality)}</Badge>
                </div>
              ))}
            </div>
            <div className="mt-5 border-t border-slate-100 pt-4">
              <h4 className="text-sm font-semibold text-slate-800">Foto referensi enrollment</h4>
              <p className="mt-0.5 text-xs text-slate-500">Diambil otomatis dari frame frontal untuk verifikasi visual HRD dan penanganan indikasi duplikat (retensi terbatas).</p>
              <div className="mt-3">
                {reviewThumb
                  ? <img src={reviewThumb} className="h-24 w-24 rounded-lg object-cover ring-2 ring-emerald-200" alt="Foto referensi enrollment" />
                  : <div className="flex h-24 w-24 items-center justify-center rounded-lg bg-slate-100 text-center text-[11px] text-slate-400">Belum ada</div>}
              </div>
            </div>
            <div className="mt-5 border-t border-slate-100 pt-4">
              <h4 className="text-sm font-semibold text-slate-800">Foto profil (opsional)</h4>
              <p className="mt-0.5 text-xs text-slate-500">Satu foto profil untuk verifikasi visual HRD. Memerlukan persetujuan terpisah; jika tidak diambil, hanya template matematis yang disimpan.</p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {profilePhoto
                  ? <img src={profilePhoto} className="h-20 w-20 rounded-lg object-cover" alt="Foto profil" />
                  : <div className="flex h-20 w-20 items-center justify-center rounded-lg bg-slate-100 text-xs text-slate-400">Belum ada</div>}
                <button className="btn-secondary" onClick={takeProfilePhoto}>Ambil dari Kamera</button>
                {profilePhoto && (
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <input type="checkbox" checked={photoConsent} onChange={(e) => setPhotoConsent(e.target.checked)} />
                    Saya setuju menyimpan foto profil ini
                  </label>
                )}
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <button className="btn-primary" disabled={busy || frames.length < POSES.length} onClick={submit}>{busy ? "Menyimpan..." : "Simpan Template Wajah"}</button>
              <button className="btn-secondary" onClick={retake}>Ulangi Pengambilan</button>
            </div>
          </Card>
          <Card className="card-pad">
            <h3 className="font-semibold text-slate-900">Yang Akan Disimpan</h3>
            <ul className="mt-2 space-y-2 text-sm text-slate-500">
              <li>• {frames.length} template embedding (rata-rata skor {Math.round(frames.reduce((a, f) => a + f.quality, 0) / Math.max(1, frames.length))}/100)</li>
              <li>• Versi model: faceapi-128d-v1</li>
              <li>• Consent ID dan timestamp persetujuan</li>
              <li>• {profilePhoto && photoConsent ? "1 foto profil (dengan consent)" : "Tanpa foto mentah"}</li>
            </ul>
            <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
              Sistem akan memeriksa duplikasi terhadap seluruh database. Jika wajah terindikasi mirip dengan karyawan lain, enrollment ditahan untuk review Super Admin.
            </div>
          </Card>
        </div>
      )}

      {step === "held" && result && (
        <Card className="card-pad">
          <div className="mx-auto max-w-xl text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-amber-100 text-amber-600">
              <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" d="M12 9v4M12 17h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /></svg>
            </div>
            <h2 className="text-xl font-bold text-slate-900">Enrollment Ditahan untuk Review</h2>
            <p className="mt-2 text-sm text-slate-600">{result.message}</p>
            <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              Kandidat mirip: <b>{result.candidate?.name}</b> (skor {Math.round((result.candidate?.score ?? 0) * 100)}%)
            </div>
            <div className="mt-4 flex justify-center gap-2">
              <a className="btn-secondary" href={isSuper ? "#/employees" : "#/"}>
                {isSuper ? "Kembali ke Karyawan" : "Kembali ke Beranda"}
              </a>
              {isSuper && <a className="btn-primary" href="#/enrollment-review">Review Duplikat (Super Admin)</a>}
            </div>
          </div>
        </Card>
      )}

      {step === "done" && result && (
        <Card className="card-pad">
          <div className="mx-auto max-w-xl text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
              <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
            </div>
            <h2 className="text-xl font-bold text-slate-900">Enrollment Berhasil</h2>
            <p className="mt-2 text-sm text-slate-600">{result.message}</p>
            <div className="mt-3 flex justify-center gap-2 text-sm">
              <Badge className="bg-brand-100 text-brand-700">{result.templates} template</Badge>
              <Badge className="bg-emerald-100 text-emerald-700">Kualitas {result.quality_score}/100</Badge>
            </div>
            <div className="mt-5 flex justify-center gap-2">
              <a className="btn-primary" href={isSelf ? "#/" : "#/employees"}>{isSelf ? "Ke Beranda" : "Kembali ke Karyawan"}</a>
              {isSelf && <a className="btn-secondary" href="#/attend">Absen Sekarang</a>}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

function beep() {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 760;
    osc.connect(gain); gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.start(); osc.stop(ctx.currentTime + 0.18);
  } catch { /* */ }
}

export function EmployeePicker() {
  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api<{ items: any[] }>("/api/employees?limit=500&status=active")
      .then((d) => setItems(d.items)).catch(() => {}).finally(() => setLoading(false));
  }, []);
  const filtered = items.filter((e) => !search || e.name.toLowerCase().includes(search.toLowerCase()) || e.nip.includes(search));
  return (
    <div>
      <PageHeader title="Enrollment Wajah" subtitle="Khusus Super Admin: pilih karyawan yang akan didaftarkan wajahnya" />

      <Card className="card-pad mb-4 border-l-4 !border-l-brand-500">
        <div className="text-sm font-semibold text-slate-800">Apa itu Enrollment?</div>
        <p className="mt-1 text-sm text-slate-600">
          Enrollment adalah <b>pendaftaran wajah</b> karyawan ke sistem. Tanpa enrollment, karyawan
          tidak bisa melakukan absensi scan wajah. Sistem mengambil 5 pose wajah dan menyimpannya
          sebagai <b>template terenkripsi</b> (bukan foto biasa), sehingga tidak bisa disalahgunakan.
        </p>
        <ul className="mt-2 space-y-1 text-xs text-slate-500">
          <li>• <b>Enrollment live</b> — karyawan menghadap kamera langsung, dipandu 5 pose.</li>
          <li>• <b>Enrollment video cepat</b> — unggah rekaman pendek untuk mendaftarkan wajah lebih cepat.</li>
          <li>• Jika wajah mirip dengan karyawan lain, pendaftaran <b>ditahan</b> dan hanya bisa disetujui Super Admin (Review Duplikat).</li>
        </ul>
      </Card>

      <Card className="card-pad">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <input className="input max-w-md" placeholder="Cari nama atau NIP..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <a className="btn-secondary" href="#/enrollment?self=1">Daftarkan wajah saya sendiri</a>
        </div>
        <div className="mt-4 max-h-[60vh] divide-y divide-slate-100 overflow-y-auto">
          {loading && <Spinner />}
          {filtered.map((e) => (
            <div key={e.id} className="flex items-center justify-between gap-3 py-2.5">
              <div>
                <div className="text-sm font-medium text-slate-800">{e.name}</div>
                <div className="text-xs text-slate-500">{e.nip} · {e.department_name ?? "-"} · {e.enrollment_status === "enrolled" ? "Sudah terdaftar" : e.enrollment_status === "pending_review" ? "Menunggu review" : "Belum terdaftar"}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <a className="btn-secondary" href={`#/employees/${e.id}`}>Detail</a>
                <a className="btn-primary" href={`#/enrollment?employee=${e.id}`}>Enrollment live</a>
                <a className="btn-secondary" href={`#/enrollment-batch?employee=${e.id}`}>Enrollment video cepat</a>
              </div>
            </div>
          ))}
          {!loading && !filtered.length && <div className="py-8 text-center text-sm text-slate-400">Tidak ada karyawan ditemukan</div>}
        </div>
      </Card>
    </div>
  );
}
