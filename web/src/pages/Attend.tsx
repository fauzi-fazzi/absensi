/** Halaman absen mobile: 1:1 verification + geofence + liveness (FR-ATT-01, FR-GEO, FR-LIV). */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, errMsg, STATUS_LABEL } from "../lib/api";
import { useAuth } from "../lib/auth";
import { navigate, useToast } from "../lib/router";
import { CameraView, useFaceCamera } from "../lib/useFaceCamera";
import { Card, EmptyState, PageHeader, Spinner, ScorePill, Badge, ProgressBar } from "../components/ui";
import { LivenessSession, passiveLivenessScore, type FaceSample, type QualityResult } from "../lib/face";
import { deviceIntegrityFlags, fmtDistance, geoIntegrityFlags, getPosition, haversineMeters, type GeoPosition } from "../lib/geo";
import { fmtDate, fmtDuration, fmtTime } from "../lib/format";

type Phase = "loading" | "prepare" | "locating" | "scan" | "submitting" | "result" | "error";

export function AttendPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [phase, setPhase] = useState<Phase>("loading");
  const [profile, setProfile] = useState<any>(null);
  const [lastStatus, setLastStatus] = useState<any>(null);
  const [locations, setLocations] = useState<any[]>([]);
  const [position, setPosition] = useState<GeoPosition | null>(null);
  const [nearest, setNearest] = useState<{ name: string; distance: number; policy: string } | null>(null);
  const [statusMsg, setStatusMsg] = useState("Posisikan wajah di dalam bingkai");
  const [tone, setTone] = useState<"neutral" | "ok" | "fail" | "warn">("neutral");
  const [quality, setQuality] = useState(0);
  const [liveness, setLiveness] = useState(0);
  const [challengeHint, setChallengeHint] = useState("");
  const [result, setResult] = useState<any>(null);
  const [geoError, setGeoError] = useState("");
  const [busy, setBusy] = useState(false);
  const [livenessMode, setLivenessMode] = useState<string>("passive");
  const [livenessThreshold, setLivenessThreshold] = useState(0.5);

  const bufferRef = useRef<{ sample: FaceSample; time: number }[]>([]);
  const livenessRef = useRef<LivenessSession | null>(null);
  const capturedRef = useRef(false);
  const lockedRef = useRef(false);
  const videoHolder = useRef<HTMLVideoElement | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, ls, locs] = await Promise.all([
        api<any>("/api/me/profile"),
        api<any>("/api/attendance/last-status"),
        api<{ items: any[] }>("/api/locations"),
      ]);
      setProfile(p); setLastStatus(ls); setLocations(locs.items);
      setLivenessMode(ls.liveness?.mode ?? "passive");
      setLivenessThreshold(Number(ls.liveness?.threshold ?? 0.5));
      if (p.employee?.enrollment_status !== "enrolled") { setPhase("prepare"); return; }
      setPhase("locating");
      locate();
    } catch (e) {
      toast(errMsg(e), "error");
      setPhase("prepare");
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const locate = async () => {
    setPhase("locating"); setGeoError("");
    try {
      const pos = await getPosition();
      setPosition(pos);
      const flags = geoIntegrityFlags(pos);
      if (flags.length) toast("Peringatan integritas lokasi terdeteksi dan akan ditandai pada log.", "warning");
      let best: any = null;
      for (const loc of locations) {
        const d = haversineMeters(pos.lat, pos.lng, loc.lat, loc.lng);
        if (!best || d < best.distance) best = { name: loc.name, distance: d, policy: loc.policy };
      }
      setNearest(best);
      setPhase("scan");
    } catch (e: any) {
      setGeoError(errMsg(e));
      setPhase("error");
    }
  };

  const onSample = (sample: FaceSample, q: QualityResult) => {
    if (lockedRef.current || capturedRef.current) return;
    setQuality(q.score);

    if (q.score < 45 || q.issues.length) {
      bufferRef.current = [];
      setTone("warn");
      setStatusMsg(q.issues[0] ?? "Posisikan wajah dengan jelas");
      return;
    }

    bufferRef.current.push({ sample, time: sample.time });
    if (bufferRef.current.length > 14) bufferRef.current.shift();
    const buffer = bufferRef.current;
    const passive = passiveLivenessScore(buffer, videoHolder.current!);
    setLiveness(passive.score);

    if (buffer.length < 6) { setTone("neutral"); setStatusMsg("Tahan posisi..."); return; }

    // Liveness pasif wajib lolos (anti foto/layar dasar)
    if (passive.score < Math.max(0.4, livenessThreshold - 0.1)) {
      setTone("fail");
      setStatusMsg("Verifikasi keaslian gagal. Pastikan wajah asli dan pencahayaan cukup.");
      bufferRef.current = [];
      livenessRef.current = null;
      return;
    }

    // Tantangan aktif acak hanya pada mode ketat (liveness_mode = passive+active).
    // Default "passive": absensi lebih cepat tanpa kedip/tengok (dapat diubah Super Admin).
    if (livenessMode === "passive+active") {
      if (!livenessRef.current) {
        livenessRef.current = new LivenessSession(2);
        setTone("neutral");
        setStatusMsg(`Verifikasi: ${livenessRef.current.current?.label}`);
        setChallengeHint(livenessRef.current.current?.label ?? "");
      }
      const session = livenessRef.current;
      const update = session.update(sample);
      if (!session.done) {
        setTone("neutral");
        setStatusMsg(update.hint || `Verifikasi: ${session.current?.label ?? ""}`);
        setChallengeHint(update.hint);
        return;
      }
    }

    capturedRef.current = true;
    setTone("ok");
    setStatusMsg("Wajah terverifikasi — mengirim absensi...");
    submit(sample, Math.max(passive.score, 0.7));
  };

  const submit = async (sample: FaceSample, livenessScore: number) => {
    setPhase("submitting");
    const integrity = deviceIntegrityFlags();
    const payload = {
      mode: "mobile",
      embedding: Array.from(sample.descriptor),
      match_score: null,
      liveness_score: Number(livenessScore.toFixed(3)),
      liveness_mode: livenessMode === "passive+active" && livenessRef.current?.done ? "passive+active" : "passive",
      lat: position?.lat, lng: position?.lng, gps_accuracy: position?.accuracy,
      idempotency_key: crypto.randomUUID(),
      nonce: crypto.randomUUID(),
      event_time: new Date().toISOString(),
      integrity_failed: integrity.length > 0,
      is_mock_location: false,
    };
    try {
      const res = await api<any>("/api/attendance/scan", { body: payload });
      setResult(res);
      setPhase("result");
      beep(true);
      setTimeout(() => navigate("/my-history"), 6000);
    } catch (e: any) {
      setTone("fail");
      setStatusMsg(errMsg(e));
      if (e?.extra?.distance_m != null) setNearest((n) => n ? { ...n, distance: e.extra.distance_m } : n);
      toast(errMsg(e), "error");
      capturedRef.current = false;
      livenessRef.current = null;
      bufferRef.current = [];
      setPhase("scan");
    }
  };

  const { videoRef, engine, message } = useFaceCamera({ onSample, paused: phase !== "scan" && phase !== "submitting" });
  React.useEffect(() => { videoHolder.current = videoRef.current; }, [videoRef.current, engine]);

  if (phase === "loading") return <Spinner label="Memuat data absensi..." />;

  const enrolled = profile?.employee?.enrollment_status === "enrolled";

  if (!enrolled) {
    return (
      <div>
        <PageHeader title="Absen Saya" subtitle="Daftarkan wajah Anda terlebih dahulu untuk dapat absen" />
        <Card className="card-pad max-w-2xl">
          <div className="flex items-start gap-4">
            <div className="rounded-xl bg-amber-100 p-3 text-amber-700">
              <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" d="M12 9v4M12 17h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /></svg>
            </div>
            <div>
              <h3 className="font-semibold text-slate-900">Wajah belum terdaftar</h3>
              <p className="mt-1 text-sm text-slate-500">
                Anda dapat mendaftarkan wajah sendiri (self-enrollment) dengan persetujuan biometrik, atau minta bantuan HRD.
                {profile?.consent ? " Consent Anda sudah tercatat — lanjutkan pengambilan wajah." : " Anda akan diminta menyetujui pemberitahuan privasi terlebih dahulu."}
              </p>
              <div className="mt-4 flex gap-2">
                <a className="btn-primary" href="#/enrollment?self=1">Daftarkan Wajah Saya</a>
                <a className="btn-secondary" href="#/my-privacy">Pelajari Privasi Data</a>
              </div>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Absen Saya"
        subtitle={<>Scan wajah untuk {lastStatus?.suggested_type === "out" ? "check-out" : "check-in"} · {fmtDate(new Date().toISOString())}</>}
        actions={
          <div className="flex items-center gap-2">
            {nearest && (
              <Badge className={nearest.distance <= 150 ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}>
                {nearest.name} · {fmtDistance(nearest.distance)}
              </Badge>
            )}
            <button className="btn-secondary" onClick={locate}>Perbarui Lokasi</button>
          </div>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {phase === "error" ? (
            <Card><EmptyState title="Lokasi tidak tersedia" description={geoError} action={<button className="btn-primary mt-2" onClick={locate}>Coba Lagi</button>} /></Card>
          ) : phase === "result" && result ? (
            <ResultCard result={result} />
          ) : (
            <CameraView videoRef={videoRef} message={engine === "ready" ? statusMsg : message} tone={tone} className="aspect-[3/4] w-full sm:aspect-[4/3]">
              <div className="absolute inset-x-0 bottom-0 space-y-2 bg-gradient-to-t from-slate-900/90 to-transparent p-4">
                <div className="flex items-center gap-3">
                  <span className="w-20 text-xs text-white/80">Kualitas</span>
                  <div className="flex-1"><ProgressBar value={quality} tone={quality > 60 ? "emerald" : quality > 40 ? "amber" : "red"} track="dark" /></div>
                  <span className="w-10 text-right text-xs font-semibold text-white">{quality}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-20 text-xs text-white/80">Liveness</span>
                  <div className="flex-1"><ProgressBar value={liveness * 100} tone={liveness > 0.6 ? "emerald" : "amber"} track="dark" /></div>
                  <span className="w-10 text-right text-xs font-semibold text-white">{Math.round(liveness * 100)}</span>
                </div>
              </div>
            </CameraView>
          )}
          {challengeHint && phase === "scan" && (
            <div className="mt-3 rounded-xl bg-brand-50 px-4 py-3 text-center text-sm font-semibold text-brand-700">
              Tantangan liveness: {challengeHint}
            </div>
          )}
          {phase === "submitting" && <div className="mt-3 text-center text-sm text-slate-500">Mengirim absensi ke server...</div>}
        </div>

        <div className="space-y-4">
          <Card className="card-pad">
            <h3 className="font-semibold text-slate-900">Status Hari Ini</h3>
            {lastStatus?.today ? (
              <div className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between"><span className="text-slate-500">Shift</span><span className="font-medium">{lastStatus.today.shift_name} ({lastStatus.today.shift_start}–{lastStatus.today.shift_end})</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Masuk</span><span className="font-medium">{lastStatus.today.in_time ?? "-"}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Pulang</span><span className="font-medium">{lastStatus.today.out_time ?? "-"}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Jam kerja</span><span className="font-medium">{fmtDuration(lastStatus.today.work_minutes)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Terlambat</span><span className="font-medium">{lastStatus.today.late_minutes ? `${lastStatus.today.late_minutes} menit` : "-"}</span></div>
              </div>
            ) : <p className="mt-2 text-sm text-slate-500">Belum ada data hari ini.</p>}
          </Card>
          <Card className="card-pad">
            <h3 className="font-semibold text-slate-900">Tips Scan Cepat</h3>
            <ul className="mt-2 space-y-1.5 text-sm text-slate-500">
              <li>• Cari pencahayaan cukup, hindari lampu tepat di belakang</li>
              <li>• Lepas masker/topi bila diminta</li>
              <li>• Tahan posisi sejenak sampai bingkai berubah hijau</li>
              {livenessMode !== "passive+active" && <li>• Mode cepat aktif: tanpa tantangan kedip/tengok</li>}
            </ul>
          </Card>
          {position && (
            <Card className="card-pad text-xs text-slate-500">
              <div>GPS: {position.lat.toFixed(6)}, {position.lng.toFixed(6)}</div>
              <div>Akurasi: ±{Math.round(position.accuracy)} m · diambil {fmtTime(new Date(position.timestamp).toISOString())}</div>
              <div className="mt-1">Lokasi hanya diambil saat absen (tanpa pelacakan latar belakang).</div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function ResultCard({ result }: { result: any }) {
  const isIn = result.action === "in";
  return (
    <Card className="card-pad fade-up">
      <div className="flex flex-col items-center py-6 text-center">
        <div className={`mb-4 flex h-20 w-20 items-center justify-center rounded-full ${isIn ? "bg-emerald-100 text-emerald-600" : "bg-sky-100 text-sky-600"}`}>
          <svg className="h-10 w-10" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
        </div>
        <h2 className="text-xl font-bold text-slate-900">{isIn ? "Check-in Berhasil" : "Check-out Berhasil"}</h2>
        <p className="mt-1 text-slate-500">{STATUS_LABEL[result.status] ?? result.status} · {result.local_time} ({result.local_date})</p>
        <div className="mt-4 w-full max-w-sm rounded-xl bg-slate-50 p-4 text-left text-sm">
          <div className="flex justify-between py-1"><span className="text-slate-500">Karyawan</span><span className="font-medium">{result.employee?.name}</span></div>
          <div className="flex justify-between py-1"><span className="text-slate-500">Status</span><Badge className="bg-brand-100 text-brand-700">{STATUS_LABEL[result.status] ?? result.status}</Badge></div>
          {result.late_minutes > 0 && <div className="flex justify-between py-1"><span className="text-slate-500">Terlambat</span><span className="font-medium text-amber-600">{result.late_minutes} menit</span></div>}
          {result.overtime_minutes > 0 && <div className="flex justify-between py-1"><span className="text-slate-500">Lembur</span><span className="font-medium text-sky-600">{fmtDuration(result.overtime_minutes)}</span></div>}
          {result.work_minutes > 0 && <div className="flex justify-between py-1"><span className="text-slate-500">Jam kerja</span><span className="font-medium">{fmtDuration(result.work_minutes)}</span></div>}
          <div className="flex justify-between py-1"><span className="text-slate-500">Skor wajah</span><ScorePill value={result.match_score ?? null} /></div>
        </div>
        <p className="mt-3 text-xs text-slate-400">Halaman akan berpindah ke riwayat dalam beberapa detik...</p>
        <div className="mt-3 flex gap-2">
          <a className="btn-secondary" href="#/my-history">Lihat Riwayat</a>
          <a className="btn-primary" href="#/attend" onClick={() => window.location.reload()}>Selesai</a>
        </div>
      </div>
    </Card>
  );
}

function beep(ok: boolean) {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = ok ? 880 : 300;
    osc.connect(gain); gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.start(); osc.stop(ctx.currentTime + 0.35);
  } catch { /* audio opsional */ }
}
