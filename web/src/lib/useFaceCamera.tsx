/** Hook kamera + deteksi wajah berkelanjutan (dipakai halaman kiosk, absen, enrollment). */
import { useEffect, useRef, useState } from "react";
import { assessQuality, detectFace, loadFaceEngine, type FaceSample, type QualityResult } from "../lib/face";

export type EngineState = "loading" | "ready" | "error";

export function useFaceCamera(options: {
  onSample: (sample: FaceSample, quality: QualityResult) => void;
  intervalMs?: number;
  paused?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [engine, setEngine] = useState<EngineState>("loading");
  const [message, setMessage] = useState("Menyiapkan kamera...");
  const [error, setError] = useState<string | null>(null);
  const onSampleRef = useRef(options.onSample);
  onSampleRef.current = options.onSample;
  const pausedRef = useRef(options.paused ?? false);
  pausedRef.current = options.paused ?? false;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    let ready = false;
    let busy = false;
    let consecutiveErrors = 0;
    let backendFallbackTried = false;
    let loggedFirst = false;
    let firstFullDetection = false;

    const withTimeout = <T,>(p: Promise<T>, ms: number) =>
      Promise.race([
        p,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
      ]);

    const loop = async () => {
      if (disposed) return;
      const video = videoRef.current;
      // Tempelkan stream saat elemen <video> sudah tersedia (halaman bisa merender
      // video setelah fase loading, sehingga ref baru terisi belakangan).
      if (video && stream && video.srcObject !== stream) {
        video.srcObject = stream;
        video.play().catch(() => {});
      }
      if (ready && video && video.srcObject && !busy && !pausedRef.current) {
        busy = true;
        // Inferensi pertama mengompilasi shader (bisa 10-30 detik di perangkat lambat).
        // Beri waktu panjang sampai deteksi penuh pertama berhasil, lalu 8 detik.
        const timeoutMs = firstFullDetection ? 8000 : 90_000;
        const slowHint = setTimeout(() => {
          if (!firstFullDetection) setMessage("Menyiapkan mesin pengenalan wajah (sekali saja, mohon tunggu)...");
        }, 3500);
        try {
          const sample = await withTimeout(detectFace(video), timeoutMs);
          consecutiveErrors = 0;
          if (sample) {
            firstFullDetection = true;
            if (!loggedFirst) {
              loggedFirst = true;
              const backend = (window as any).faceapi?.tf?.getBackend?.();
              console.log(`[faceattend] deteksi wajah aktif (backend: ${backend ?? "?"})`);
            }
            onSampleRef.current(sample, assessQuality(video, sample));
          }
        } catch (e: any) {
          consecutiveErrors++;
          const msg = String(e?.message ?? e);
          if (!backendFallbackTried && /webgl|backend|context|shader/i.test(msg)) {
            // WebGL bermasalah -> pindah ke CPU sekali (lebih lambat tapi jalan)
            backendFallbackTried = true;
            try {
              const f = (window as any).faceapi;
              await f.tf.setBackend("cpu");
              await f.tf.ready();
              console.warn("[faceattend] WebGL bermasalah, beralih ke backend CPU:", msg);
              setMessage("Beralih ke mode kompatibilitas (CPU)...");
            } catch (e2) {
              console.error("[faceattend] gagal beralih ke CPU:", e2);
            }
          } else if (consecutiveErrors >= 3) {
            console.error("[faceattend] deteksi wajah gagal:", msg);
            setEngine("error");
            setError(`Deteksi wajah gagal: ${msg}. Muat ulang halaman (Ctrl+Shift+R); bila berlanjut, coba browser Chromium terbaru.`);
            setMessage(`Deteksi wajah gagal: ${msg}`);
          }
        } finally {
          clearTimeout(slowHint);
        }
        busy = false;
      }
      timer = setTimeout(loop, options.intervalMs ?? 130);
    };

    (async () => {
      try {
        if (!window.isSecureContext) {
          throw new Error(
            `Browser memblokir kamera pada koneksi tidak aman. Buka lewat https:// atau http://localhost — Anda saat ini di ${location.origin}. ` +
            `Jika harus diakses dari perangkat lain (tablet kiosk), pasang HTTPS/reverse proxy terlebih dahulu.`,
          );
        }
        const f = await loadFaceEngine((m) => setMessage(m));
        if (!f) throw new Error("engine");
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Browser ini tidak menyediakan akses kamera (getUserMedia).");
        setMessage("Meminta izin kamera...");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          video.play().catch(() => {});
        }
        ready = true;
        setEngine("ready");
        setMessage("Posisikan wajah di dalam bingkai");
        loop();
      } catch (e: any) {
        if (disposed) return;
        setEngine("error");
        setError(cameraErrorMessage(e));
        setMessage(cameraErrorMessage(e));
      }
    })();

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { videoRef, engine, message, setMessage, error };
}

function cameraErrorMessage(e: any): string {
  const name = e?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") return "Izin kamera ditolak. Aktifkan izin kamera lalu muat ulang halaman.";
  if (name === "NotFoundError") return "Kamera tidak ditemukan pada perangkat ini.";
  if (name === "NotReadableError") return "Kamera sedang dipakai aplikasi lain. Tutup aplikasi tersebut lalu coba lagi.";
  return e?.message ?? "Kamera gagal dimuat.";
}

export function CameraView({ videoRef, message, tone = "neutral", overlay, children, className = "" }: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  message?: string;
  tone?: "neutral" | "ok" | "fail" | "warn";
  overlay?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  const toneClass = tone === "ok" ? "ok" : tone === "fail" ? "fail" : "";
  return (
    <div>
      <div className={`relative overflow-hidden rounded-2xl bg-slate-900 ${className}`}>
        <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
        <div className={`scan-oval ${toneClass}`}><div /></div>
        {overlay}
        {children}
      </div>
      {message && (
        <div role="status" aria-live="polite" className={`mt-2 flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-center text-[13px] font-medium leading-snug shadow-sm transition-colors sm:text-sm ${CAMERA_TONE[tone]}`}>
          <ToneIcon tone={tone} />
          <span>{message}</span>
        </div>
      )}
    </div>
  );
}

const CAMERA_TONE: Record<"neutral" | "ok" | "fail" | "warn", string> = {
  neutral: "bg-slate-800 text-slate-100",
  ok: "bg-emerald-600 text-white",
  warn: "bg-amber-500 text-white",
  fail: "bg-red-600 text-white",
};

function ToneIcon({ tone }: { tone: "neutral" | "ok" | "fail" | "warn" }) {
  const cls = "h-4 w-4 shrink-0";
  if (tone === "ok") return <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>;
  if (tone === "fail") return <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" /></svg>;
  if (tone === "warn") return <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path strokeLinecap="round" d="M12 9v4M12 17h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /></svg>;
  return <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path strokeLinecap="round" d="M12 16v-5M12 8h.01" /></svg>;
}
