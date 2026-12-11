/** Halaman absen mobile dengan pilihan jenis absensi (Masuk/Pulang/Izin) dan pembatasan status harian. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, errMsg, STATUS_LABEL } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/router";
import { CameraView, useFaceCamera } from "../lib/useFaceCamera";
import { Card, EmptyState, PageHeader, Spinner, ScorePill, Badge, ProgressBar, ConfirmButton, Modal } from "../components/ui";
import { passiveLivenessScore, eyeAspectRatio, mouthMetrics, facePose, type FaceSample, type QualityResult } from "../lib/face";
import { deviceIntegrityFlags, fmtDistance, geoIntegrityFlags, getPosition, haversineMeters, type GeoPosition } from "../lib/geo";
import { fmtDate, fmtDuration, fmtTime } from "../lib/format";
import { canvasToDataUrl } from "../lib/image";

type Phase = "menu" | "locating" | "scan" | "submitting" | "result" | "error" | "prepare";

export function AttendPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [phase, setPhase] = useState<Phase>("prepare");
  const [selectedType, setSelectedType] = useState<"in" | "out" | null>(null);
  const [profile, setProfile] = useState<any>(null);
  const [lastStatus, setLastStatus] = useState<any>(null);
  const [locations, setLocations] = useState<any[]>([]);
  const [position, setPosition] = useState<GeoPosition | null>(null);
  const [nearest, setNearest] = useState<{ name: string; distance: number; policy: string; radius?: number } | null>(null);
  const [statusMsg, setStatusMsg] = useState("Posisikan wajah di dalam bingkai");
  const [tone, setTone] = useState<"neutral" | "ok" | "fail" | "warn">("neutral");
  const [quality, setQuality] = useState(0);
  const [liveness, setLiveness] = useState(0);
  const [challengeHint, setChallengeHint] = useState("");
  const [result, setResult] = useState<any>(null);
  const [geoError, setGeoError] = useState("");
  const [fraudAlert, setFraudAlert] = useState("");
  const [livenessMode, setLivenessMode] = useState<string>("passive");
  const [livenessAction, setLivenessAction] = useState<string>("smile");
  const [resetAllowed, setResetAllowed] = useState(false);
  const [failModal, setFailModal] = useState({ open: false, message: "", attempts: 0, retryUntil: 0, retryLeft: 0 });
  const [smilePhase, setSmilePhase] = useState<"" | "neutral" | "smile">("");
  const failCountRef = useRef(0);
  const [livenessThreshold, setLivenessThreshold] = useState(0.5);

  const bufferRef = useRef<{ sample: FaceSample; time: number }[]>([]);
  const blinkRef = useRef({
    start: 0, closed: false, prompted: false, done: false, frames: 0,
    baseline: 0.3, minEar: 1, maxEar: 0, ears: [] as number[],
    action: "", mouthRatios: [] as number[], mouthLifts: [] as number[], openCount: 0,
  });
  const smileBaseRef = useRef({
    start: 0, ready: false, width: 0, lift: 0, box: 0, yaw: 0, pitch: 0, hits: 0,
    widths: [] as number[], lifts: [] as number[], boxes: [] as number[], yaws: [] as number[], pitches: [] as number[],
  });
  const capturedRef = useRef(false);
  const lockedRef = useRef(false);
  const retryBlockRef = useRef(0);
  const challengeRef = useRef<{ token: string; action: string } | null>(null);
  const videoHolder = useRef<HTMLVideoElement | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, ls, locs] = await Promise.all([
        api<any>("/api/me/profile"),
        api<any>("/api/attendance/last-status"),
        api<{ items: any[] }>("/api/locations"),
      ]);
      setProfile(p); setLastStatus(ls);
      setLocations(Array.isArray(ls.work_locations) ? ls.work_locations : locs.items);
      setLivenessMode(ls.liveness?.mode ?? "passive");
      setLivenessAction(ls.liveness?.action ?? "smile");
      setResetAllowed(!!ls.test?.reset_attendance);
      setLivenessThreshold(Number(ls.liveness?.threshold ?? 0.5));
      if (p.employee?.enrollment_status !== "enrolled") { setPhase("prepare"); return; }
      setPhase("menu");
    } catch (e) {
      toast(errMsg(e), "error");
      setPhase("prepare");
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const startScan = async (type: "in" | "out") => {
    setSelectedType(type);
    setPhase("locating");
    setGeoError("");
    setFraudAlert("");
    failCountRef.current = 0;
    lockedRef.current = false;
    setFailModal({ open: false, message: "", attempts: 0, retryUntil: 0, retryLeft: 0 });
    try {
      const pos = await getPosition();
      setPosition(pos);
      const flags = geoIntegrityFlags(pos);
      if (flags.length) toast("Peringatan integritas lokasi terdeteksi dan akan ditandai pada log.", "warning");
      let best: any = null;
      for (const loc of locations) {
        const d = haversineMeters(pos.lat, pos.lng, loc.lat, loc.lng);
        if (!best || d < best.distance) best = { name: loc.name, distance: d, policy: loc.policy, radius: loc.radius_m };
      }
      setNearest(best);
      capturedRef.current = false;
      bufferRef.current = [];
      resetLiveness();
      retryBlockRef.current = 0;
      if (livenessMode === "passive+active") await fetchChallenge();
      setPhase("scan");
    } catch (e: any) {
      setGeoError(errMsg(e));
      setPhase("error");
    }
  };

  /** Ambil tantangan liveness sekali pakai dari server sebelum scan. */
  const fetchChallenge = async () => {
    try {
      const c = await api<{ token: string; action: string }>("/api/liveness/start", { body: {} });
      challengeRef.current = { token: c.token, action: c.action };
      setLivenessAction(c.action);
    } catch {
      challengeRef.current = null;
    }
  };

  const resetAttendance = async () => {
    try {
      const r = await api<{ deleted_logs: number }>("/api/attendance/reset-own", { body: {} });
      toast(`Presensi hari ini dihapus (${r.deleted_logs} log). Silakan scan ulang.`, "success");
      await load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const resetLiveness = () => {
    blinkRef.current = { start: 0, closed: false, prompted: false, done: false, frames: 0, baseline: 0.3, minEar: 1, maxEar: 0, ears: [], action: "", mouthRatios: [], mouthLifts: [], openCount: 0 };
    smileBaseRef.current = { start: 0, ready: false, width: 0, lift: 0, box: 0, yaw: 0, pitch: 0, hits: 0, widths: [], lifts: [], boxes: [], yaws: [], pitches: [] };
    setSmilePhase("");
  };

  useEffect(() => {
    if (!failModal.open) return;
    const t = setInterval(() => {
      setFailModal((m) => m.open ? { ...m, retryLeft: Math.max(0, Math.ceil((m.retryUntil - Date.now()) / 1000)) } : m);
    }, 250);
    return () => clearInterval(t);
  }, [failModal.open]);

  const registerFailure = (message: string, retrySec?: number) => {
    failCountRef.current += 1;
    if (retrySec != null || failCountRef.current >= 3) {
      lockedRef.current = true;
      const secs = Math.max(1, Math.round(retrySec ?? 5));
      setFailModal({ open: true, message, attempts: failCountRef.current, retryUntil: Date.now() + secs * 1000, retryLeft: secs });
    }
  };

  const closeFailModal = () => setFailModal({ open: false, message: "", attempts: 0, retryUntil: 0, retryLeft: 0 });

  const retryScan = async () => {
    if (failModal.retryLeft > 0) return;
    closeFailModal();
    lockedRef.current = false;
    failCountRef.current = 0;
    capturedRef.current = false;
    retryBlockRef.current = 0;
    bufferRef.current = [];
    resetLiveness();
    if (livenessMode === "passive+active") await fetchChallenge();
    setTone("neutral");
    setStatusMsg("Posisikan wajah di dalam bingkai");
    setChallengeHint("");
    setPhase("scan");
  };

  const backToMenu = () => {
    closeFailModal();
    lockedRef.current = false;
    failCountRef.current = 0;
    capturedRef.current = false;
    bufferRef.current = [];
    challengeRef.current = null;
    resetLiveness();
    setPhase("menu");
  };

  const onSample = (sample: FaceSample, q: QualityResult) => {
    if (lockedRef.current || capturedRef.current) return;
    // Jeda setelah gagal: cegah aplikasi mengirim scan berulang otomatis
    // (sebelumnya 1 percobaan pengguna bisa tercatat 5x gagal).
    const waitMs = retryBlockRef.current - Date.now();
    if (waitMs > 0) {
      bufferRef.current = [];
      setTone("warn");
      setStatusMsg(`Tunggu ${Math.ceil(waitMs / 1000)} detik sebelum mencoba lagi...`);
      return;
    }
    setQuality(q.score);

    if (q.score < 35 || (q.issues.length && !blinkRef.current.start)) {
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

    if (buffer.length < 4) { setTone("neutral"); setStatusMsg("Tahan posisi..."); return; }

    if (!blinkRef.current.start && passive.score < Math.max(0.45, livenessThreshold - 0.05)) {
      setTone("fail");
      setStatusMsg("Verifikasi keaslian gagal. Pastikan wajah asli dan pencahayaan cukup.");
      bufferRef.current = [];
      return;
    }

    // Liveness real-time sesuai aksi yang diatur (default: tersenyum).
    if (livenessMode === "passive+active") {
      const action = challengeRef.current?.action || livenessAction || "smile";
      const wantBlink = action === "auto" || action === "blink";
      const wantSmile = action === "auto" || action === "smile";
      const wantMouth = action === "auto" || action === "mouth_open";
      const promptMsg = action === "smile" ? "Silakan tersenyum ke kamera..."
        : action === "blink" ? "Silakan berkedip sekali..."
          : action === "mouth_open" ? "Silakan buka mulut sedikit..."
            : "Silakan berkedip, tersenyum, atau buka mulut...";
      const hintMsg = action === "smile" ? "Tersenyum"
        : action === "blink" ? "Berkedip"
          : action === "mouth_open" ? "Buka mulut"
            : "Kedip / Senyum / Buka mulut";
      const b = blinkRef.current;
      if (!b.start) {
        b.start = Date.now(); b.frames = 0; b.baseline = 0.3;
        b.minEar = 1; b.maxEar = 0; b.ears = []; b.closed = false; b.prompted = false; b.done = false;
        b.action = ""; b.mouthRatios = []; b.mouthLifts = []; b.openCount = 0;
      }
      b.frames += 1;

      if (action === "smile") {
        // Wajib netral dulu lalu tersenyum: foto yang sudah tersenyum tidak punya transisi.
        const sb = smileBaseRef.current;
        if (!sb.start) sb.start = Date.now();
        const m = mouthMetrics(sample);
        const pose = facePose(sample);
        if (!sb.ready) {
          setSmilePhase("neutral");
          sb.widths.push(m.widthRatio);
          sb.lifts.push(m.cornerLift);
          sb.boxes.push(sample.box.width);
          sb.yaws.push(pose.yaw);
          sb.pitches.push(pose.pitch);
          const elapsed = Date.now() - sb.start;
          if (elapsed < 1300 || sb.widths.length < 4) {
            b.prompted = false;
            setTone("neutral");
            setStatusMsg("Tahan ekspresi netral dulu ya...");
            return;
          }
          const avg = (arr: number[]) => arr.reduce((x, y) => x + y, 0) / Math.max(1, arr.length);
          sb.width = avg(sb.widths);
          sb.lift = avg(sb.lifts);
          sb.box = avg(sb.boxes);
          sb.yaw = avg(sb.yaws);
          sb.pitch = avg(sb.pitches);
          sb.ready = true;
          b.prompted = true;
          setSmilePhase("smile");
          setChallengeHint("Tersenyum");
        }
        const stable = Math.abs(sample.box.width - sb.box) / Math.max(1, sb.box) < 0.08
          && Math.abs(pose.yaw - sb.yaw) < 0.07 && Math.abs(pose.pitch - sb.pitch) < 0.07;
        const smiling = m.widthRatio >= sb.width * 1.10 || m.cornerLift >= sb.lift + 0.025;
        if (stable && smiling) sb.hits += 1; else sb.hits = 0;
        if (sb.hits >= 2) {
          b.done = true;
          b.action = "smile";
        }
        if (!b.done) {
          if (Date.now() - sb.start > 12000) {
            setTone("fail");
            setStatusMsg("Senyum belum terdeteksi. Pastikan wajah asli (bukan foto) dan tersenyum menghadap kamera.");
            registerFailure("Senyum belum terdeteksi. Pastikan wajah asli, cahaya cukup, lalu tersenyum menghadap kamera.");
            bufferRef.current = [];
            resetLiveness();
            return;
          }
          setTone("neutral");
          setStatusMsg(stable ? "Silakan tersenyum ke kamera..." : "Jaga wajah/perangkat tetap diam, lalu tersenyum...");
          return;
        }
        setChallengeHint("");
      } else {
        if (wantBlink) {
          const ear = eyeAspectRatio(sample);
          b.minEar = Math.min(b.minEar, ear);
          b.maxEar = Math.max(b.maxEar, ear);
          b.ears.push(ear);
          if (b.ears.length > 20) b.ears.shift();
          const top = [...b.ears].sort((x, y) => y - x).slice(0, 5);
          b.baseline = top.reduce((a, v) => a + v, 0) / Math.max(1, top.length);
          const closeThreshold = Math.max(0.13, Math.min(0.22, b.baseline * 0.8));
          const openThreshold = Math.max(0.18, Math.min(0.27, b.baseline * 0.92));
          if (ear <= closeThreshold) b.closed = true;
          else if (b.closed && ear >= openThreshold) { b.done = true; b.action = "blink"; b.closed = false; }
          if (!b.done && b.frames >= 5 && (b.maxEar - b.minEar) >= 0.06 && ear >= b.minEar + 0.03) {
            b.done = true; b.action = "blink";
          }
        }

        if (!b.done && (wantSmile || wantMouth)) {
          const m = mouthMetrics(sample);
          b.mouthRatios.push(m.widthRatio);
          b.mouthLifts.push(m.cornerLift);
          if (b.mouthRatios.length > 20) b.mouthRatios.shift();
          if (b.mouthLifts.length > 20) b.mouthLifts.shift();
          const lowest = [...b.mouthRatios].sort((x, y) => x - y).slice(0, 5);
          const neutralWidth = lowest.reduce((a, v) => a + v, 0) / Math.max(1, lowest.length);
          const lowLifts = [...b.mouthLifts].sort((x, y) => x - y).slice(0, 5);
          const neutralLift = lowLifts.reduce((a, v) => a + v, 0) / Math.max(1, lowLifts.length);
          if (wantSmile && b.frames >= 4 && neutralWidth > 0 && (m.widthRatio >= neutralWidth * 1.08 || m.cornerLift >= neutralLift + 0.02)) {
            b.done = true; b.action = "smile";
          }
          if (wantMouth) {
            if (m.openRatio >= 0.24) b.openCount += 1; else b.openCount = 0;
            if (!b.done && b.openCount >= 2) { b.done = true; b.action = "mouth_open"; }
          }
        }

        if (!b.done) {
          const elapsed = Date.now() - b.start;
          if (elapsed > 12000) {
            setTone("fail");
            setStatusMsg("Belum ada gerakan wajah terdeteksi. Silakan coba lagi.");
            registerFailure("Belum ada gerakan wajah terdeteksi. Pastikan wajah asli terlihat jelas, lalu coba lagi.");
            bufferRef.current = [];
            resetLiveness();
            return;
          }
          if (elapsed > 2000 && !b.prompted) {
            b.prompted = true;
            setChallengeHint(hintMsg);
          }
          setTone("neutral");
          setStatusMsg(b.prompted ? promptMsg : "Tahan posisi sebentar...");
          return;
        }
        setChallengeHint("");
      }
    }

    capturedRef.current = true;
    setTone("ok");
    setStatusMsg("Wajah terverifikasi — mengirim absensi...");
    const proof = livenessMode === "passive+active" && blinkRef.current.done
      ? {
          challenges: [blinkRef.current.action || "blink"],
          duration: Date.now() - blinkRef.current.start,
          frames: blinkRef.current.frames,
        }
      : undefined;
    submit(sample, Math.max(passive.score, 0.7), proof);
  };

  /** Ambil satu frame bukti dari kamera (kecil, untuk audit HRD). */
  const captureEvidence = (): string | undefined => {
    try {
      const video = videoHolder.current;
      if (!video || !video.videoWidth) return undefined;
      const maxW = 320;
      const scale = Math.min(1, maxW / video.videoWidth);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return undefined;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvasToDataUrl(canvas, 0.6);
    } catch { return undefined; }
  };

  const submit = async (sample: FaceSample, livenessScore: number, proof?: { challenges: string[]; duration: number; frames: number }) => {
    setPhase("submitting");
    const deviceFlags = deviceIntegrityFlags();
    const geoFlags = position ? geoIntegrityFlags(position) : [];
    const payload = {
      mode: "mobile",
      type: selectedType,
      embedding: Array.from(sample.descriptor),
      match_score: null,
      liveness_score: Number(livenessScore.toFixed(3)),
      liveness_mode: proof ? "passive+active" : livenessMode,
      liveness_challenges: proof?.challenges,
      liveness_duration_ms: proof?.duration,
      liveness_frames: proof?.frames,
      liveness_token: challengeRef.current?.token,
      evidence: captureEvidence(),
      lat: position?.lat, lng: position?.lng, gps_accuracy: position?.accuracy,
      idempotency_key: crypto.randomUUID(),
      nonce: crypto.randomUUID(),
      event_time: new Date().toISOString(),
      integrity_failed: deviceFlags.length > 0,
      is_mock_location: geoFlags.some((f) => f === "accuracy_tidak_wajar" || f === "timestamp_lokasi_menyimpang"),
      geo_flags: geoFlags,
    };
    try {
      const res = await api<any>("/api/attendance/scan", { body: payload });
      failCountRef.current = 0;
      challengeRef.current = null;
      setResult(res);
      setPhase("result");
      beep(true);
    } catch (e: any) {
      const retrySec = e?.status === 429 ? Math.max(1, Number(e?.extra?.retry_after_sec ?? 15)) : 4;
      retryBlockRef.current = Date.now() + retrySec * 1000;
      if (e?.code === "face_mismatch_other") setFraudAlert(errMsg(e));
      setTone("fail");
      setStatusMsg(e?.status === 429 ? `Terkunci sementara. Coba lagi dalam ${retrySec} detik.` : errMsg(e));
      if (e?.extra?.distance_m != null) setNearest((n) => n ? { ...n, distance: e.extra.distance_m } : n);
      toast(errMsg(e), "error");
      const counted = ["face_mismatch", "face_mismatch_other", "gray_zone", "liveness_failed", "liveness_active_required", "temporarily_locked", "not_enrolled"].includes(String(e?.code));
      if (counted) {
        registerFailure(errMsg(e), e?.status === 429 ? Number(e?.extra?.retry_after_sec ?? 15) : undefined);
      }
      capturedRef.current = false;
      resetLiveness();
      bufferRef.current = [];
      if (livenessMode === "passive+active") await fetchChallenge();
      setPhase("scan");
    }
  };

  const { videoRef, engine, message } = useFaceCamera({ onSample, paused: phase !== "scan" && phase !== "submitting", intervalMs: 80 });
  React.useEffect(() => { videoHolder.current = videoRef.current; }, [videoRef.current, engine]);

  if (phase === "prepare" && !profile) return <Spinner label="Memuat data presensi..." />;

  const enrolled = profile?.employee?.enrollment_status === "enrolled";
  const today = lastStatus?.today;
  const hasIn = !!today?.in_time;
  const hasOut = !!today?.out_time;
  const stepIndex = phase === "menu" ? 0 : phase === "result" ? 2 : 1;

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
                Anda dapat mendaftarkan wajah sendiri (self-enrollment) dengan persetujuan biometrik, atau minta bantuan Super Admin.
              </p>
              <div className="mt-4 flex gap-2">
                <a className="btn-primary" href="#/enrollment?self=1">Daftarkan Wajah Saya</a>
              </div>
              <p className="mt-2 text-xs text-slate-500">Butuh bantuan? Hubungi Super Admin.</p>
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
        subtitle={`Pilih jenis presensi hari ini · ${fmtDate(new Date().toISOString())}`}
        actions={
          hasIn || hasOut ? (
            <Badge className={hasIn && hasOut ? "bg-emerald-100 text-emerald-700" : "bg-sky-100 text-sky-700"}>
              {hasIn && hasOut ? "Presensi lengkap" : hasIn ? "Sudah absen berangkat" : "Belum absen"}
            </Badge>
          ) : nearest ? (
            <Badge className={nearest.distance <= 150 ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}>
              {nearest.name} · {fmtDistance(nearest.distance)}
            </Badge>
          ) : undefined
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Masuk</div>
          <div className={`mt-0.5 text-lg font-bold ${hasIn ? "text-emerald-700" : "text-slate-300"}`}>{today?.in_time ?? "--:--"}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Pulang</div>
          <div className={`mt-0.5 text-lg font-bold ${hasOut ? "text-sky-700" : "text-slate-300"}`}>{today?.out_time ?? "--:--"}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Jam kerja</div>
          <div className="mt-0.5 text-lg font-bold text-slate-800">{today?.work_minutes ? fmtDuration(today.work_minutes) : "--"}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Terlambat</div>
          <div className={`mt-0.5 text-lg font-bold ${today?.late_minutes ? "text-amber-600" : "text-slate-800"}`}>
            {today?.late_minutes ? `${today.late_minutes} mnt` : "—"}
          </div>
        </div>
      </div>

      <div className="mb-4 flex items-center gap-1.5 overflow-x-auto text-xs sm:gap-2">
        {["Pilih Presensi", "Verifikasi Wajah", "Selesai"].map((label, i) => (
          <div key={label} className="flex flex-1 items-center gap-1.5">
            {i > 0 && <div className="h-px min-w-3 flex-1 bg-slate-200" />}
            <div className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 font-medium ${i < stepIndex ? "bg-emerald-100 text-emerald-700" : i === stepIndex ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-500"}`}>
              <span className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${i < stepIndex ? "bg-emerald-600 text-white" : i === stepIndex ? "bg-white text-brand-700" : "bg-slate-300 text-white"}`}>
                {i < stepIndex ? "✓" : i + 1}
              </span>
              {label}
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {phase === "locating" ? (
            <Card className="card-pad py-12">
              <Spinner label="Mendeteksi lokasi Anda..." />
              <p className="mt-2 text-center text-xs text-slate-500">Izinkan akses lokasi untuk memastikan Anda berada di area kerja.</p>
            </Card>
          ) : phase === "menu" ? (
            <Card className="card-pad py-8 space-y-5">
              <div className="text-center">
                <h2 className="text-xl font-bold text-slate-900">Pilih Presensi</h2>
                <p className="mt-1 text-sm text-slate-500">Langkah 1 dari 3 — pilih jenis presensi, lalu tersenyum ke kamera.</p>
              </div>

              <div className="mx-auto grid max-w-2xl gap-3 md:grid-cols-3">
                <button
                  disabled={hasIn}
                  onClick={() => startScan("in")}
                  className={`flex flex-col items-start gap-2 rounded-2xl border p-4 text-left transition ${
                    hasIn ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400" : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                  }`}
                >
                  <span className="flex items-center gap-2 font-semibold">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M11 16l-4-4m0 0l4-4m-4 4h14m-5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h7a3 3 0 013 3v1" /></svg>
                    Absen Berangkat
                  </span>
                  <span className="text-xs opacity-80">{hasIn ? `Sudah tercatat pukul ${today.in_time}` : "Mulai kerja hari ini"}</span>
                  <span className={`mt-0.5 text-[11px] font-semibold ${hasIn ? "text-emerald-600" : "text-emerald-600"}`}>{hasIn ? "✓ Sudah tercatat" : "Ketuk untuk scan"}</span>
                </button>

                <button
                  disabled={!hasIn || hasOut}
                  onClick={() => startScan("out")}
                  className={`flex flex-col items-start gap-2 rounded-2xl border p-4 text-left transition ${
                    !hasIn || hasOut ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400" : "border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100"
                  }`}
                >
                  <span className="flex items-center gap-2 font-semibold">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>
                    Absen Pulang
                  </span>
                  <span className="text-xs opacity-80">
                    {hasOut ? `Sudah tercatat pukul ${today.out_time}` : !hasIn ? "Absen berangkat terlebih dahulu" : "Selesai kerja hari ini"}
                  </span>
                  <span className={`mt-0.5 text-[11px] font-semibold ${!hasIn || hasOut ? "text-slate-400" : "text-sky-600"}`}>{hasOut ? "✓ Sudah tercatat" : !hasIn ? "Menunggu absen berangkat" : "Ketuk untuk scan"}</span>
                </button>

                <a
                  href="#/my-leave"
                  className="flex flex-col items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-left text-amber-800 transition hover:bg-amber-100"
                >
                  <span className="flex items-center gap-2 font-semibold">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                    Izin / Sakit
                  </span>
                  <span className="text-xs opacity-80">Tidak bisa hadir hari ini</span>
                  <span className="mt-0.5 text-[11px] font-semibold text-amber-600">Ajukan izin / tidak berangkat</span>
                </a>
              </div>

              {hasIn && hasOut && (
                <div className="mx-auto max-w-md rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">
                  Presensi hari ini sudah lengkap. Terima kasih atas kerja keras Anda!
                </div>
              )}

              {resetAllowed && (
                <details className="mx-auto max-w-xl rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-left">
                  <summary className="cursor-pointer text-xs font-semibold text-slate-600">Mode uji (khusus pengujian)</summary>
                  <p className="mt-1 text-xs text-slate-500">Hapus presensi hari ini untuk mencoba scan berulang.</p>
                  <ConfirmButton className="btn-danger mt-2 !py-1 !text-xs" message="hapus seluruh presensi hari ini?" onConfirm={resetAttendance}>
                    Hapus Presensi Hari Ini
                  </ConfirmButton>
                </details>
              )}

              <div className="mx-auto max-w-xl rounded-xl border border-slate-200 bg-slate-50 p-3 text-left">
                <div className="text-xs font-semibold text-slate-700">Pengingat</div>
                <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
                  <li>• Pastikan wajah terlihat jelas, tanpa masker/topi, dan cahaya cukup.</li>
                  <li>• Absen <b>berangkat</b> saat tiba dan <b>pulang</b> sebelum meninggalkan kantor.</li>
                  <li>• Gunakan wajah sendiri; titip absen terdeteksi dan dilaporkan.</li>
                  <li>• Di luar area kerja? Ajukan <b>Tugas Luar</b> melalui menu Pengajuan.</li>
                </ul>
              </div>
            </Card>
          ) : phase === "error" ? (
            <Card>
              <EmptyState
                title="Lokasi tidak tersedia"
                description={geoError}
                action={
                  <div className="mt-2 flex flex-wrap justify-center gap-2">
                    <button className="btn-primary" onClick={() => startScan(selectedType ?? "in")}>Coba Lagi</button>
                    <a className="btn-secondary" href="#/my-leave">Ajukan Tugas Luar / Izin</a>
                  </div>
                }
              />
            </Card>
          ) : phase === "result" && result ? (
            <ResultCard result={result} />
          ) : (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-700">
                  Mode: {selectedType === "in" ? "Absen Berangkat" : "Absen Pulang"}
                </span>
                <button className="btn-secondary !text-xs !py-1" onClick={() => setPhase("menu")}>Kembali ke Menu</button>
              </div>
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
              {phase === "scan" && livenessMode === "passive+active" && livenessAction === "smile" && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div className={`rounded-xl border px-3 py-2 ${smilePhase === "neutral" ? "border-brand-400 bg-brand-50" : "border-slate-200 bg-white"}`}>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <span className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${smilePhase === "smile" ? "bg-emerald-600 text-white" : "bg-brand-600 text-white"}`}>
                        {smilePhase === "smile" ? "✓" : "1"}
                      </span>
                      Wajah netral
                    </div>
                    <div className="mt-1 pl-[22px] text-[11px] text-slate-500">Tahan ±1 detik</div>
                  </div>
                  <div className={`rounded-xl border px-3 py-2 ${smilePhase === "smile" ? "border-emerald-400 bg-emerald-50" : "border-slate-200 bg-white"}`}>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <span className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${smilePhase === "smile" ? "bg-emerald-600 text-white" : "bg-slate-300 text-white"}`}>2</span>
                      Tersenyum
                    </div>
                    <div className="mt-1 pl-[22px] text-[11px] text-slate-500">Setelah langkah 1</div>
                  </div>
                </div>
              )}
              {phase === "scan" && nearest?.radius != null && nearest.distance > nearest.radius && (
                <div className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">
                  Lokasi Anda {fmtDistance(nearest.distance)} dari {nearest.name} (radius {nearest.radius} m).{" "}
                  {nearest.policy === "flexible"
                    ? "Absensi tetap dicatat dan ditandai untuk review."
                    : "Absensi dapat ditolak — mendekatlah ke area kerja atau ajukan penugasan tugas luar."}
                </div>
              )}
              {position && phase === "scan" && (
                <div className="mt-2 text-center text-xs text-slate-500">
                  Akurasi GPS ±{Math.round(position.accuracy)} m
                  {position.accuracy > 100 ? " — sebaiknya cari area terbuka agar lokasi lebih presisi." : ""}
                  {" · "}
                  <a className="link" href="#/my-leave">Di luar area? Ajukan tugas luar / izin</a>
                </div>
              )}
            </div>
          )}
          {phase === "submitting" && <div className="mt-3 text-center text-sm text-slate-500">Mengirim absensi ke server...</div>}
          {fraudAlert && (
            <div className="mt-3 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <svg className="mt-0.5 h-5 w-5 flex-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              </svg>
              <div>
                <div className="font-semibold">Percobaan memakai wajah karyawan lain</div>
                <div className="mt-0.5 text-xs">{fraudAlert} Percobaan ini tercatat dan dilaporkan ke HRD/atasan.</div>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-4">
          <Card className="card-pad">
            <h3 className="font-semibold text-slate-900">Shift Hari Ini</h3>
            {today ? (
              <div className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between"><span className="text-slate-500">Shift</span><span className="font-medium">{today.shift_name}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Jam kerja</span><span className="font-medium">{today.shift_start}–{today.shift_end}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Durasi</span><span className="font-medium">{fmtDuration(today.work_minutes)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Status</span>
                  <span className={`font-medium ${hasIn && hasOut ? "text-emerald-600" : hasIn ? "text-sky-600" : "text-slate-400"}`}>
                    {hasIn && hasOut ? "Lengkap" : hasIn ? "Sudah masuk" : "Belum absen"}
                  </span>
                </div>
              </div>
            ) : <p className="mt-2 text-sm text-slate-500">Belum ada data hari ini.</p>}
          </Card>
          {locations.length > 0 && (
            <Card className="card-pad">
              <h3 className="font-semibold text-slate-900">Area Kerja</h3>
              <ul className="mt-2 space-y-1.5 text-sm text-slate-500">
                {locations.slice(0, 4).map((l) => (
                  <li key={l.id} className="flex items-start justify-between gap-2">
                    <span className="truncate">• {l.name}</span>
                    <span className="flex-none text-xs text-slate-400">{l.radius_m ? `${l.radius_m} m` : l.policy ?? ""}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card className="card-pad">
            <h3 className="font-semibold text-slate-900">Aturan Presensi</h3>
            <ul className="mt-2 space-y-1.5 text-sm text-slate-500">
              <li>• Pilih tombol Berangkat atau Pulang sebelum scan wajah.</li>
              <li>• Absen berangkat hanya sekali per hari kerja.</li>
              <li>• Selesaikan absen pulang setelah jam kerja berakhir.</li>
            </ul>
          </Card>
        </div>
      </div>

      <Modal
        open={failModal.open}
        onClose={backToMenu}
        title="Presensi Gagal"
        footer={
          <>
            <button className="btn-secondary" onClick={backToMenu}>Kembali</button>
            <button className="btn-primary" disabled={failModal.retryLeft > 0} onClick={retryScan}>
              {failModal.retryLeft > 0 ? `Coba Lagi (${failModal.retryLeft}s)` : "Coba Lagi"}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <div className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{failModal.message}</div>
          <p className="text-slate-600">
            Percobaan gagal: <b>{failModal.attempts}×</b>. Pastikan pencahayaan cukup, wajah tidak tertutup,
            dan gunakan wajah asli (bukan foto/video).
          </p>
          {failModal.retryLeft > 0 && (
            <p className="text-xs text-slate-500">Tunggu {failModal.retryLeft} detik sebelum mencoba lagi.</p>
          )}
        </div>
      </Modal>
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
        <h2 className="text-xl font-bold text-slate-900">{isIn ? "Absen Berangkat Berhasil" : "Absen Pulang Berhasil"}</h2>
        <p className="mt-1 text-slate-500">{STATUS_LABEL[result.status] ?? result.status} · {result.local_time} ({result.local_date})</p>
        <div className="mt-4 w-full max-w-sm rounded-xl bg-slate-50 p-4 text-left text-sm">
          <div className="flex justify-between py-1"><span className="text-slate-500">Karyawan</span><span className="font-medium">{result.employee?.name}</span></div>
          <div className="flex justify-between py-1"><span className="text-slate-500">Status</span><Badge className="bg-brand-100 text-brand-700">{STATUS_LABEL[result.status] ?? result.status}</Badge></div>
          {result.late_minutes > 0 && <div className="flex justify-between py-1"><span className="text-slate-500">Terlambat</span><span className="font-medium text-amber-600">{result.late_minutes} menit</span></div>}
          {result.overtime_minutes > 0 && <div className="flex justify-between py-1"><span className="text-slate-500">Lembur</span><span className="font-medium text-sky-600">{fmtDuration(result.overtime_minutes)}</span></div>}
          {result.work_minutes > 0 && <div className="flex justify-between py-1"><span className="text-slate-500">Jam kerja</span><span className="font-medium">{fmtDuration(result.work_minutes)}</span></div>}
        </div>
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
