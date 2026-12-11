/**
 * Enrollment cepat dari video untuk Super Admin.
 * Video diproses on-device: frame diambil otomatis, quality gate + liveness + diversity,
 * lalu embedding dikirim ke endpoint enrollment yang sama dengan alur live.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useRoute, useToast } from "../lib/router";
import { Badge, Card, EmptyState, PageHeader, ProgressBar, Spinner } from "../components/ui";
import {
  assessQuality, cosineSimilarityF, detectFace, loadFaceEngine,
  passiveLivenessScore, yawRatio, type FaceSample, type LivenessFrame,
} from "../lib/face";
import { canvasToDataUrl } from "../lib/image";

type Frame = {
  embedding: number[];
  quality: number;
  pose: string;
  live: number;
  time: number;
};

const MIN_QUALITY = 55;
const MIN_LIVENESS = 0.45;
const MAX_FRAMES = 12;
const DUPLICATE_COSINE = 0.985;

function pitchRatio(sample: FaceSample): number {
  const lm = sample.landmarkPositions;
  const avg = (a: number, b: number) => {
    let x = 0, y = 0;
    for (let i = a; i <= b; i++) { x += lm[i].x; y += lm[i].y; }
    const n = b - a + 1;
    return { x: x / n, y: y / n };
  };
  const eyeL = avg(36, 41), eyeR = avg(42, 47), nose = lm[30];
  const inter = Math.max(1, Math.hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y));
  return (nose.y - (eyeL.y + eyeR.y) / 2) / inter;
}

function poseOf(sample: FaceSample): string {
  const yaw = yawRatio(sample);
  const pitch = pitchRatio(sample);
  if (yaw < -0.11) return "Tengok kiri";
  if (yaw > 0.11) return "Tengok kanan";
  if (pitch < 0.3) return "Wajah atas";
  if (pitch > 0.65) return "Wajah bawah";
  return "Frontal";
}

function seekTo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error("Gagal membaca frame video.")); };
    const timer = setTimeout(() => { cleanup(); reject(new Error("Timeout membaca frame video.")); }, 6000);
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener("seeked", done);
      video.removeEventListener("error", fail);
    };
    video.addEventListener("seeked", done);
    video.addEventListener("error", fail);
    video.currentTime = time;
  });
}

export function EnrollmentBatchPage() {
  const { user } = useAuth();
  const { query } = useRoute();
  const { toast } = useToast();

  const [employees, setEmployees] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [employeeId, setEmployeeId] = useState<number | null>(Number(query.get("employee")) || null);
  const [status, setStatus] = useState<any>(null);
  const [doc, setDoc] = useState<any>(null);
  const [agreed, setAgreed] = useState(false);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [reviewThumb, setReviewThumb] = useState<string | null>(null);
  const [stage, setStage] = useState<"idle" | "extracting" | "ready" | "saving" | "done" | "held" | "error">("idle");
  const [progress, setProgress] = useState(0);
  const [info, setInfo] = useState("Pilih karyawan untuk memulai.");
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const loadEmployees = useCallback(async () => {
    try {
      const d = await api<{ items: any[] }>("/api/employees?limit=500&status=active");
      setEmployees(d.items);
    } catch (e) { toast(errMsg(e), "error"); }
  }, [toast]);

  const loadStatus = useCallback(async (id: number) => {
    setStage("idle"); setFrames([]); setReviewThumb(null); setError(""); setAgreed(false);
    try {
      const [d, s] = await Promise.all([
        api<any>("/api/enrollment/consent-document"),
        api<any>(`/api/enrollment/status/${id}`),
      ]);
      setDoc(d.document); setStatus(s);
      setInfo(s.consent ? "Consent aktif. Unggah video wajah karyawan." : "Consent belum ada. Minta persetujuan terlebih dahulu.");
    } catch (e) { setError(errMsg(e)); setStage("error"); }
  }, []);

  useEffect(() => { loadEmployees(); }, [loadEmployees]);
  useEffect(() => { if (employeeId) loadStatus(employeeId); }, [employeeId, loadStatus]);
  useEffect(() => () => { if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current); }, []);

  const filtered = useMemo(() => employees.filter((e) =>
    !search || e.name.toLowerCase().includes(search.toLowerCase()) || e.nip.includes(search)), [employees, search]);

  const approveConsent = async () => {
    if (!employeeId || !doc || !agreed) return;
    try {
      await api("/api/enrollment/consent", {
        body: { employee_id: employeeId, document_version: doc.version, approved: true, device_info: navigator.userAgent.slice(0, 200) },
      });
      toast("Consent tersimpan", "success");
      await loadStatus(employeeId);
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const extract = async (file: File) => {
    if (!employeeId || !file) return;
    if (!file.type.startsWith("video/")) { toast("Pilih file video (MP4/WebM).", "error"); return; }
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    setStage("extracting"); setFrames([]); setError(""); setProgress(0);
    setInfo("Memuat mesin pengenalan wajah...");
    const video = videoRef.current!;
    try {
      await loadFaceEngine((m) => setInfo(m));
      video.src = url;
      video.muted = true;
      video.playsInline = true;
      await new Promise<void>((resolve, reject) => {
        if (video.readyState >= 2) return resolve();
        video.onloadeddata = () => resolve();
        video.onerror = () => reject(new Error("Video tidak dapat dibaca. Coba format MP4/WebM lain."));
      });

      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 20;
      const step = Math.max(0.25, Math.min(0.6, duration / 30));
      const samples = Math.min(60, Math.ceil(duration / step));
      const candidates: Frame[] = [];
      const livenessBuffer: LivenessFrame[] = [];

      for (let i = 0; i < samples; i++) {
        const t = Math.min(duration - 0.05, i * step);
        await seekTo(video, t);
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
        setProgress(Math.round(((i + 1) / samples) * 100));
        const sample = await detectFace(video);
        if (!sample) continue;
        const quality = assessQuality(video, sample);
        if (quality.score < MIN_QUALITY) continue;
        livenessBuffer.push({ sample, time: sample.time });
        if (livenessBuffer.length > 12) livenessBuffer.shift();
        const live = passiveLivenessScore(livenessBuffer, video).score;
        if (live < MIN_LIVENESS) continue;
        candidates.push({
          embedding: sample.descriptor,
          quality: quality.score,
          pose: poseOf(sample),
          live,
          time: t,
        });
      }

      if (candidates.length < 5) {
        throw new Error(`Hanya ${candidates.length} frame lolos quality gate. Minimal 5 frame. Gunakan video dengan wajah jelas, pencahayaan cukup, dan gerak kepala perlahan.`);
      }

      // Pilih frame terbaik yang cukup beragam (menghindari duplikat hampir identik).
      const picked: Frame[] = [];
      for (const c of candidates.sort((a, b) => b.quality - a.quality)) {
        if (picked.length >= MAX_FRAMES) break;
        if (picked.some((p) => cosineSimilarityF(p.embedding, c.embedding) > DUPLICATE_COSINE)) continue;
        picked.push(c);
      }
      setFrames(picked);

      const thumbSource = picked.find((f) => f.pose === "Frontal") ?? picked[0];
      await seekTo(video, thumbSource.time);
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      const canvas = document.createElement("canvas");
      canvas.width = 240; canvas.height = 240;
      const ctx = canvas.getContext("2d");
      if (ctx && video.videoWidth) {
        const s = Math.min(video.videoWidth, video.videoHeight);
        ctx.drawImage(video, (video.videoWidth - s) / 2, (video.videoHeight - s) / 2, s, s, 0, 0, 240, 240);
        setReviewThumb(canvasToDataUrl(canvas, 0.82));
      }

      const poses = [...new Set(picked.map((f) => f.pose))];
      setInfo(`${picked.length} frame berkualitas dipilih dari ${candidates.length} kandidat. Variasi pose: ${poses.join(", ")}.`);
      setStage("ready");
    } catch (e: any) {
      setError(errMsg(e));
      setInfo("Gagal memproses video.");
      setStage("error");
    }
  };

  const save = async () => {
    if (!employeeId || frames.length < 5) return;
    setStage("saving");
    try {
      const avg = frames.reduce((a, f) => a + f.quality, 0) / frames.length;
      const res = await api<any>("/api/enrollment/templates", {
        body: {
          employee_id: employeeId,
          embeddings: frames.map((f) => ({ embedding: f.embedding, quality: f.quality, pose: f.pose })),
          model_version: "faceapi-128d-v1",
          quality_score: avg,
          review_thumb: reviewThumb,
          source: "video_batch",
        },
      });
      setResult(res);
      setStage(res.status === "held" ? "held" : "done");
      toast(res.message ?? "Enrollment tersimpan", res.status === "held" ? "warning" : "success");
      if (employeeId) await loadStatus(employeeId);
    } catch (e) {
      toast(errMsg(e), "error");
      setStage("ready");
    }
  };

  if (!user || (user.role !== "hrd" && user.role !== "superadmin")) {
    return <Card className="card-pad"><EmptyState title="Akses ditolak" description="Halaman ini hanya untuk Super Admin." /></Card>;
  }

  const selected = employees.find((e) => e.id === employeeId);

  return (
    <div>
      <PageHeader
        title="Enrollment Video Cepat"
        subtitle="Unggah satu video wajah karyawan; sistem mengambil banyak frame berkualitas otomatis agar pengenalan lebih akurat."
        actions={<a className="btn-secondary" href="#/enrollment">Enrollment live</a>}
      />

      <video ref={videoRef} className="hidden" playsInline muted />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="card-pad lg:col-span-1">
          <h3 className="font-semibold text-slate-900">1. Pilih Karyawan</h3>
          <input className="input mt-3" placeholder="Cari nama atau NIP..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="mt-3 max-h-80 divide-y divide-slate-100 overflow-y-auto">
            {filtered.map((e) => (
              <button key={e.id} onClick={() => setEmployeeId(e.id)}
                className={`flex w-full items-center justify-between gap-2 px-1 py-2 text-left text-sm ${employeeId === e.id ? "text-brand-700" : "text-slate-700"}`}>
                <span>
                  <span className="block font-medium">{e.name}</span>
                  <span className="block text-xs text-slate-500">{e.nip} · {e.enrollment_status === "enrolled" ? "sudah terdaftar" : "belum terdaftar"}</span>
                </span>
                {employeeId === e.id && <Badge className="bg-brand-100 text-brand-700">Dipilih</Badge>}
              </button>
            ))}
            {!filtered.length && <div className="py-6 text-center text-xs text-slate-400">Tidak ada karyawan</div>}
          </div>

          {selected && status && (
            <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <div><b>{selected.name}</b></div>
              <div className="mt-1">Consent: {status.consent ? "aktif" : "belum ada"}</div>
              <div>Template aktif: {status.templates.filter((t: any) => t.is_active).length}</div>
            </div>
          )}
        </Card>

        <Card className="card-pad lg:col-span-2">
          <h3 className="font-semibold text-slate-900">2. Persetujuan &amp; Video</h3>
          {!employeeId && <p className="mt-3 text-sm text-slate-500">Pilih karyawan terlebih dahulu.</p>}

          {employeeId && status && !status.consent && doc && (
            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
              <div className="text-sm font-semibold text-amber-900">{doc.title}</div>
              <p className="mt-1 text-xs text-amber-800">Versi {doc.version} · {doc.updated_at}. Data disimpan sebagai template terenkripsi, bukan foto mentah.</p>
              <label className="mt-3 flex items-start gap-2 text-xs text-amber-900">
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                Saya menyetujui pemrosesan data biometrik wajah {selected?.name} untuk keperluan absensi sesuai UU PDP.
              </label>
              <button className="btn-primary mt-3" disabled={!agreed} onClick={approveConsent}>Setujui &amp; Lanjutkan</button>
            </div>
          )}

          {employeeId && status?.consent && (
            <div className="mt-3">
              <label className="block text-xs font-medium text-slate-600">File video (MP4/WebM, 10–30 detik)</label>
              <input type="file" accept="video/*" className="input mt-2"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) extract(f); }} />
              <p className="mt-2 text-xs text-slate-500">
                Rekam karyawan dengan gerakan kepala perlahan: lurus → kiri → kanan → atas → bawah, dengan pencahayaan cukup.
              </p>
              {(stage === "extracting" || stage === "saving") && (
                <div className="mt-4">
                  <ProgressBar value={stage === "saving" ? 100 : progress} tone="emerald" />
                  <p className="mt-2 text-xs text-slate-500">{info}</p>
                </div>
              )}
              {stage !== "extracting" && stage !== "saving" && <p className="mt-3 text-xs text-slate-500">{info}</p>}
              {error && <p className="mt-3 rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p>}
            </div>
          )}
        </Card>
      </div>

      {stage === "ready" && (
        <Card className="card-pad mt-4">
          <h3 className="font-semibold text-slate-900">3. Hasil Ekstraksi</h3>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {frames.map((f, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-2 text-center">
                <div className="text-[11px] font-medium text-slate-600">{f.pose}</div>
                <Badge className="mt-1 bg-emerald-100 text-emerald-700">Kualitas {Math.round(f.quality)}</Badge>
                <div className="mt-1 text-[10px] text-slate-400">liveness {f.live.toFixed(2)}</div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {reviewThumb && <img src={reviewThumb} className="h-20 w-20 rounded-lg object-cover ring-2 ring-emerald-200" alt="Referensi wajah" />}
            <button className="btn-primary" onClick={save}>Simpan {frames.length} Template</button>
            <button className="btn-secondary" onClick={() => { setFrames([]); setReviewThumb(null); setStage("idle"); }}>Ulangi</button>
          </div>
        </Card>
      )}

      {(stage === "done" || stage === "held") && result && (
        <Card className="card-pad mt-4">
          <h3 className="font-semibold text-slate-900">{stage === "done" ? "Enrollment Berhasil" : "Enrollment Ditahan"}</h3>
          <p className="mt-2 text-sm text-slate-600">{result.message}</p>
          {stage === "done" && (
            <div className="mt-3 flex gap-2 text-sm">
              <Badge className="bg-brand-100 text-brand-700">{result.templates} template</Badge>
              <Badge className="bg-emerald-100 text-emerald-700">Kualitas {result.quality_score}/100</Badge>
            </div>
          )}
          <a className="btn-secondary mt-4" href="#/employees">Kembali ke Karyawan</a>
        </Card>
      )}
    </div>
  );
}
