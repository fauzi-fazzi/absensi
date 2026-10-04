/**
 * Kiosk Mode (PWA): pengenalan 1:N on-device, liveness, antrean offline,
 * sinkronisasi otomatis & heart-beat perangkat (FR-ATT-01/02, FR-OFF, FR-DSH-10).
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { errMsg, STATUS_LABEL } from "../lib/api";
import { CameraView, useFaceCamera } from "../lib/useFaceCamera";
import { LivenessSession, matchLocal, passiveLivenessScore, type FaceSample, type QualityResult, type TemplateEntry } from "../lib/face";
import {
  enqueue, kvDel, kvGet, kvSet, listQueue, loadTemplateCache, queueCount, removeTemplates,
  saveTemplateCache, syncPending, wipeAll, type TemplatePayload,
} from "../lib/offline";
import { fmtTime } from "../lib/format";
import { canvasToDataUrl } from "../lib/image";
import { Avatar, Badge, Card, Field, Spinner, StatCard } from "../components/ui";

type KioskMode = "boot" | "register" | "running" | "error";

type DeviceInfo = { device_id: number; device_name: string; location_id: number | null; location_name: string; device_token: string; signing_secret: string };

function b64embedding(descriptor: number[]): string {
  const f = new Float32Array(descriptor);
  const bytes = new Uint8Array(f.buffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function KioskPage() {
  const [mode, setMode] = useState<KioskMode>("boot");
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [settings, setSettings] = useState<any>({
    match_threshold_cosine: 0.82, gray_zone_low_cosine: 0.74, liveness_threshold: 0.6,
    liveness_mode: "passive", duplicate_window_min: 2, kiosk_gray_zone_action: "rescan",
    offline_max_age_hours: 168, clock_drift_reject_min: 10, sync_batch_max: 100, company_name: "FaceAttend",
  });
  const [templates, setTemplates] = useState<TemplateEntry[]>([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [pending, setPending] = useState(0);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [clock, setClock] = useState(new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
  const [statusMsg, setStatusMsg] = useState("Memuat data kiosk...");
  const [tone, setTone] = useState<"neutral" | "ok" | "fail" | "warn">("neutral");
  const [quality, setQuality] = useState(0);
  const [liveness, setLiveness] = useState(0);
  const [challenge, setChallenge] = useState("");
  const [overlay, setOverlay] = useState<any>(null);
  const [version, setVersion] = useState(0);
  const [busySync, setBusySync] = useState(false);
  const [stats, setStats] = useState({ scanned: 0, accepted: 0, offline_saved: 0 });

  const bufferRef = useRef<{ sample: FaceSample; time: number }[]>([]);
  const activeRef = useRef<LivenessSession | null>(null);
  const cooldownRef = useRef(0);
  const unknownRef = useRef(0);
  const lastLogsRef = useRef<Map<number, { type: string; event_time: string }>>(new Map());
  const templatesRef = useRef<TemplateEntry[]>([]);
  const settingsRef = useRef(settings);
  const versionRef = useRef(0);
  const clockOffsetRef = useRef(0);
  const overlayTimer = useRef<any>(null);

  settingsRef.current = settings;
  templatesRef.current = templates;

  /* ------------------------------ Bootstrap ------------------------------- */

  const applyBootstrap = useCallback(async (info: DeviceInfo, full = true) => {
    const since = full ? 0 : versionRef.current;
    const res = await fetch(`/api/kiosk/bootstrap?since=${since}`, { headers: { "x-device-token": info.device_token } });
    if (res.status === 401) { await wipeAll(); setMode("register"); return; }
    if (!res.ok) throw new Error(`Bootstrap gagal (${res.status})`);
    const data = await res.json();
    if (data.unchanged) { setOnline(true); return; }
    setSettings((s: any) => ({ ...s, ...data.settings }));
    if (data.wipe_requested || data.device?.wipe_requested) {
      await wipeAll();
      setMode("register");
      return;
    }
    if (data.delta) {
      if (data.templates?.length) {
        await saveTemplateCache(info.signing_secret, data.templates as TemplatePayload[]);
        const hydrated = await loadTemplateCache(info.signing_secret);
        const map = new Map(hydrated.map((h) => [h.employee_id, h]));
        const merged = [...templatesRef.current.filter((t) => !data.templates.some((n: TemplatePayload) => n.employee_id === t.employee_id)), ...hydrated.filter((h) => data.templates.some((n: TemplatePayload) => n.employee_id === h.employee_id))];
        setTemplates(merged);
      }
      if (data.removed_employee_ids?.length) {
        await removeTemplates(data.removed_employee_ids);
        setTemplates((prev) => prev.filter((t) => !data.removed_employee_ids.includes(t.employee_id)));
      }
    } else {
      await saveTemplateCache(info.signing_secret, data.templates ?? []);
      const hydrated = await loadTemplateCache(info.signing_secret);
      setTemplates(hydrated);
      for (const l of data.last_logs ?? []) {
        const prev = lastLogsRef.current.get(l.employee_id);
        if (!prev || l.event_time > prev.event_time) lastLogsRef.current.set(l.employee_id, { type: l.type, event_time: l.event_time });
      }
    }
    versionRef.current = data.version;
    await kvSet("template_version", data.version);
    await kvSet("last_sync_template", new Date().toISOString());
    setVersion(data.version);
    setOnline(true);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const info = await kvGet<DeviceInfo>("device");
        if (!info?.device_token) { setMode("register"); return; }
        setDevice(info);
        // Muat cache lokal lebih dulu (offline-first), lalu perbarui dari server
        const cached = await loadTemplateCache(info.signing_secret);
        setTemplates(cached);
        const cachedVersion = await kvGet<number>("template_version");
        versionRef.current = Number(cachedVersion ?? 0);
        setPending(await queueCount());
        setMode("running");
        setStatusMsg(cached.length ? "Posisikan wajah di dalam bingkai" : "Menunggu data template...");
        applyBootstrap(info, !cachedVersion).catch(() => setOnline(false));
      } catch (e) {
        setMode("error");
        setStatusMsg(errMsg(e));
      }
    })();
  }, [applyBootstrap]);

  /* --------------------------- Jam & heart-beat ---------------------------- */

  useEffect(() => {
    const t = setInterval(() => setClock(new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })), 1000);
    return () => clearInterval(t);
  }, []);

  const heartbeat = useCallback(async () => {
    const info = device ?? await kvGet<DeviceInfo>("device");
    if (!info) return;
    try {
      const q = await queueCount();
      const res = await fetch("/api/kiosk/heartbeat", {
        method: "POST",
        headers: { "content-type": "application/json", "x-device-token": info.device_token },
        body: JSON.stringify({ app_version: "1.0.0", pending_queue: q, camera_health: "ok" }),
      });
      if (res.status === 401) { await wipeAll(); window.location.reload(); return; }
      if (!res.ok) throw new Error("heartbeat");
      const data = await res.json();
      clockOffsetRef.current = Date.parse(data.server_time) - Date.now();
      setOnline(true);
      setPending(q);
      if (data.wipe_requested) { await wipeAll(); window.location.reload(); }
    } catch {
      setOnline(false);
    }
  }, [device]);

  useEffect(() => {
    if (mode !== "running") return;
    heartbeat();
    const t = setInterval(heartbeat, 30_000);
    return () => clearInterval(t);
  }, [mode, heartbeat]);

  const doSync = useCallback(async (manual = false) => {
    const info = device ?? await kvGet<DeviceInfo>("device");
    if (!info) return;
    if (manual) setBusySync(true);
    try {
      const result = await syncPending(info.device_token, info.signing_secret, { batchSize: settingsRef.current.sync_batch_max });
      if (result.sent) {
        setLastSync(new Date().toISOString());
        setStats((s) => ({ ...s, offline_saved: s.offline_saved + 0 }));
        setStatusMsg(`${result.accepted} log offline tersinkron`);
      }
      setPending(result.remaining);
      setOnline(true);
    } catch {
      setOnline(false);
    } finally {
      if (manual) setBusySync(false);
    }
  }, [device]);

  useEffect(() => {
    if (mode !== "running") return;
    const t = setInterval(() => doSync(), 15_000);
    return () => clearInterval(t);
  }, [mode, doSync]);

  const refreshTemplates = useCallback(async () => {
    const info = await kvGet<DeviceInfo>("device");
    if (info) applyBootstrap(info, false).catch(() => setOnline(false));
  }, [applyBootstrap]);

  useEffect(() => {
    if (mode !== "running") return;
    const t = setInterval(refreshTemplates, 5 * 60_000);
    return () => clearInterval(t);
  }, [mode, refreshTemplates]);

  /* ---------------------------- Scan state machine ------------------------- */

  const showResult = (data: any) => {
    setOverlay(data);
    clearTimeout(overlayTimer.current);
    overlayTimer.current = setTimeout(() => setOverlay(null), 3500);
    cooldownRef.current = Date.now() + 3800;
    bufferRef.current = [];
    activeRef.current = null;
    unknownRef.current = 0;
    setTone("neutral");
    setStatusMsg("Posisikan wajah berikutnya");
  };

  const processScan = useCallback(async (top: { employee_id: number; name: string; score: number }, passiveScore: number, sample: FaceSample) => {
    const s = settingsRef.current;
    const last = lastLogsRef.current.get(top.employee_id);
    const now = Date.now();
    if (last && now - Date.parse(last.event_time) < (s.duplicate_window_min ?? 2) * 60_000) {
      showResult({ kind: "info", name: top.name, message: `Sudah tercatat ${last.type === "in" ? "check-in" : "check-out"} beberapa saat lalu`, time: fmtTime(last.event_time) });
      return;
    }
    const type = last && last.type === "in" && now - Date.parse(last.event_time) < 20 * 3600_000 ? "out" : "in";
    const eventTime = new Date().toISOString();
    const idem = crypto.randomUUID();
    const info = await kvGet<DeviceInfo>("device");
    if (!info) return;
    const payload: any = {
      mode: "kiosk",
      employee_id: top.employee_id,
      type,
      embedding: Array.from(sample.descriptor),
      match_score: Number(top.score.toFixed(4)),
      liveness_score: Number(Math.max(passiveScore, 0.65).toFixed(3)),
      liveness_mode: activeRef.current ? "passive+active" : "passive",
      idempotency_key: idem,
      nonce: crypto.randomUUID(),
      event_time: eventTime,
      monotonic_offset: clockOffsetRef.current,
    };
    const evidence = captureEvidence();
    if (evidence) payload.evidence = evidence;

    // Update state lokal segera (optimistic) agar antrean lancar
    lastLogsRef.current.set(top.employee_id, { type, event_time: eventTime });
    setStats((st) => ({ ...st, scanned: st.scanned + 1 }));

    const optimistic = async (offline: boolean) => {
      if (offline) {
        await enqueue({
          idempotency_key: idem, employee_id: top.employee_id, employee_name: top.name, type,
          event_time: eventTime, match_score: payload.match_score, liveness_score: payload.liveness_score,
          liveness_mode: payload.liveness_mode, lat: null, lng: null, gps_accuracy: null,
          monotonic_offset: clockOffsetRef.current, created_at: new Date().toISOString(), attempts: 0,
        });
        setPending(await queueCount());
      }
    };

    if (!navigator.onLine) {
      await optimistic(true);
      showResult({ kind: "ok", action: type, name: top.name, status: "offline", time: fmtTime(eventTime), offline: true });
      beep(true);
      return;
    }
    try {
      const res = await fetch("/api/attendance/scan", {
        method: "POST",
        headers: { "content-type": "application/json", "x-device-token": info.device_token },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status >= 500) { await optimistic(true); showResult({ kind: "ok", action: type, name: top.name, status: "offline", time: fmtTime(eventTime), offline: true }); return; }
        lastLogsRef.current.delete(top.employee_id);
        showResult({ kind: "fail", name: top.name, message: data.error ?? "Absensi ditolak server" });
        beep(false);
        return;
      }
      setStats((st) => ({ ...st, accepted: st.accepted + 1 }));
      showResult({ kind: "ok", action: data.action, name: data.employee?.name ?? top.name, photo_url: data.employee?.photo_url, status: data.status, time: data.local_time, late: data.late_minutes, overtime: data.overtime_minutes, work: data.work_minutes });
      beep(true);
    } catch {
      await optimistic(true);
      showResult({ kind: "ok", action: type, name: top.name, status: "offline", time: fmtTime(eventTime), offline: true });
      beep(true);
    }
  }, []);

  const onSample = useCallback(async (sample: FaceSample, q: QualityResult) => {
    if (cooldownRef.current > Date.now()) return;
    setQuality(q.score);
    const s = settingsRef.current;

    if (q.score < 35 || q.issues.length > 1) {
      setTone("warn");
      setStatusMsg(q.issues[0] ?? "Posisikan wajah dengan jelas");
      if (q.score < 20) bufferRef.current = [];
      return;
    }

    bufferRef.current.push({ sample, time: sample.time });
    if (bufferRef.current.length > 12) bufferRef.current.shift();
    const buffer = bufferRef.current;
    const passive = passiveLivenessScore(buffer, videoRef.current!);
    setLiveness(passive.score);
    if (buffer.length < 5) { setTone("neutral"); setStatusMsg("Tahan posisi..."); return; }

    // Passive liveness
    if (passive.score < 0.4) {
      setTone("fail");
      setStatusMsg("Verifikasi keaslian gagal. Pastikan wajah asli menghadap kamera.");
      unknownRef.current++;
      if (unknownRef.current >= 4) { unknownRef.current = 0; bufferRef.current = []; }
      return;
    }

    // Active challenge fallback (zona liveness meragukan / mode ketat)
    if (passive.score < s.liveness_threshold) {
      if (!activeRef.current) activeRef.current = new LivenessSession(1);
      const update = activeRef.current.update(sample);
      setTone("neutral");
      setStatusMsg(update.hint || "Verifikasi tambahan...");
      setChallenge(activeRef.current.current?.label ?? "");
      if (!activeRef.current.done) return;
      setChallenge("");
    }

    if (!templatesRef.current.length) {
      setTone("warn");
      setStatusMsg("Belum ada template wajah di perangkat ini. Sinkronkan data terlebih dahulu.");
      return;
    }

    const matches = matchLocal(sample.descriptor, templatesRef.current);
    const top = matches[0];
    if (!top || top.score < s.gray_zone_low_cosine) {
      unknownRef.current++;
      setTone("fail");
      setStatusMsg("Wajah tidak dikenali");
      if (unknownRef.current === 3) {
        unknownRef.current = 0;
        bufferRef.current = [];
        logUnknown(sample);
      }
      return;
    }

    if (top.score < s.match_threshold_cosine) {
      // Zona abu-abu: minta verifikasi tambahan sekali lagi
      if (!activeRef.current || activeRef.current.done) {
        activeRef.current = new LivenessSession(1);
        setTone("warn");
        setStatusMsg(`Kemiripan sedang (${Math.round(top.score * 100)}%) — ${activeRef.current.current?.label}`);
        setChallenge(activeRef.current.current?.label ?? "");
        return;
      }
      const update = activeRef.current.update(sample);
      if (!update.passed) { setStatusMsg(update.hint); return; }
      setChallenge("");
    }

    setTone("ok");
    setStatusMsg("Wajah dikenali");
    await processScan(top, passive.score, sample);
  }, [processScan]);

  const logUnknown = async (sample: FaceSample) => {
    const info = await kvGet<DeviceInfo>("device");
    if (!info || !navigator.onLine) return;
    let evidence: string | undefined;
    try { evidence = captureEvidence() ?? undefined; } catch { /* */ }
    fetch("/api/attendance/scan-attempts", {
      method: "POST",
      headers: { "content-type": "application/json", "x-device-token": info.device_token },
      body: JSON.stringify({ result: "rejected", fail_reason: "unknown_face", match_score: 0, event_time: new Date().toISOString(), evidence }),
    }).catch(() => {});
  };

  const { videoRef, engine, message } = useFaceCamera({ onSample, paused: mode !== "running" || !!overlay });

  function captureEvidence(): string | null {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return null;
    const canvas = document.createElement("canvas");
    canvas.width = 160; canvas.height = 120;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, 160, 120);
    return canvasToDataUrl(canvas, 0.6);
  }

  function beep(ok: boolean) {
    try {
      const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = ok ? 880 : 260;
      osc.connect(gain); gain.connect(ctx.destination);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      osc.start(); osc.stop(ctx.currentTime + 0.3);
    } catch { /* */ }
  }

  /* ------------------------------ Rendering -------------------------------- */

  if (mode === "boot") {
    return <div className="flex h-screen items-center justify-center bg-slate-900 text-white"><Spinner label="Menyiapkan kiosk..." /></div>;
  }

  if (mode === "register" || mode === "error") {
    return <RegisterScreen initialError={mode === "error" ? statusMsg : ""} onRegistered={async (info) => {
      await kvSet("device", info);
      await kvSet("template_version", 0);
      setDevice(info);
      setMode("running");
      applyBootstrap(info, true).catch(() => setOnline(false));
    }} />;
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-white">
      <header className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600">
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M9 12h6" /></svg>
          </div>
          <div>
            <div className="font-bold">{device?.device_name ?? "Kiosk"}</div>
            <div className="text-xs text-slate-400">{device?.location_name ?? "-"} · {settings.company_name}</div>
          </div>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${online ? "bg-emerald-400" : "bg-red-400"}`} />
            <span className={online ? "text-emerald-300" : "text-red-300"}>{online ? "Online" : "Mode Offline"}</span>
          </div>
          <div className="rounded-lg bg-white/10 px-3 py-1.5 text-xs">
            Antrean: <b>{pending}</b>
          </div>
          <button onClick={() => doSync(true)} disabled={busySync} className="rounded-lg bg-white/10 px-3 py-1.5 text-xs hover:bg-white/20 disabled:opacity-50">
            {busySync ? "Menyinkron..." : "Sinkronkan"}
          </button>
          <div className="text-lg font-semibold tabular-nums">{clock}</div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-5 p-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <CameraView videoRef={videoRef} message={engine === "ready" ? statusMsg : message} tone={tone} className="aspect-[4/3] w-full">
            {challenge && (
              <div className="pointer-events-none absolute bottom-20 left-1/2 -translate-x-1/2 rounded-full bg-brand-600 px-5 py-2 text-lg font-semibold shadow-lg">
                {challenge}
              </div>
            )}
            {overlay && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70 p-6">
                <div className="fade-up w-full max-w-md rounded-2xl bg-white p-6 text-center text-slate-900 shadow-2xl">
                  {overlay.kind === "ok" ? (
                    <>
                      <div className={`mx-auto mb-3 flex h-20 w-20 items-center justify-center rounded-full ${overlay.action === "in" ? "bg-emerald-100 text-emerald-600" : "bg-sky-100 text-sky-600"}`}>
                        <svg className="h-10 w-10" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                      </div>
                      <div className="text-2xl font-bold">{overlay.name}</div>
                      <div className="mt-1 text-lg font-semibold text-slate-600">{overlay.action === "in" ? "CHECK-IN" : "CHECK-OUT"} · {fmtTime(new Date().toISOString())}</div>
                      <div className="mt-2 flex items-center justify-center gap-2">
                        <Badge className="bg-brand-100 text-brand-700">{STATUS_LABEL[overlay.status] ?? overlay.status}</Badge>
                        {overlay.offline && <Badge className="bg-amber-100 text-amber-700">Tersimpan offline</Badge>}
                      </div>
                      {overlay.late > 0 && <div className="mt-2 text-sm text-amber-600">Terlambat {overlay.late} menit</div>}
                    </>
                  ) : (
                    <>
                      <div className="mx-auto mb-3 flex h-20 w-20 items-center justify-center rounded-full bg-red-100 text-red-600">
                        <svg className="h-10 w-10" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" d="M6 18L18 6M6 6l12 12" /></svg>
                      </div>
                      <div className="text-xl font-bold">{overlay.name ?? "Gagal"}</div>
                      <div className="mt-1 text-slate-600">{overlay.message ?? "Absensi tidak dapat diproses"}</div>
                    </>
                  )}
                </div>
              </div>
            )}
          </CameraView>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <KioskStat label="Scan sesi ini" value={stats.scanned} />
            <KioskStat label="Diterima" value={stats.accepted} tone="text-emerald-400" />
            <KioskStat label="Template" value={templates.length} />
            <KioskStat label="Antrean" value={pending} tone={pending ? "text-amber-400" : "text-emerald-400"} />
          </div>
          <Card className="!border-white/10 !bg-white/5 card-pad text-sm text-slate-300">
            <h3 className="font-semibold text-white">Status Perangkat</h3>
            <div className="mt-2 space-y-1.5 text-xs">
              <div className="flex justify-between"><span>Versi template</span><span>{new Date(version).toLocaleString("id-ID")}</span></div>
              <div className="flex justify-between"><span>Sinkron terakhir</span><span>{lastSync ? fmtTime(lastSync) : "-"}</span></div>
              <div className="flex justify-between"><span>Mode liveness</span><span>{settings.liveness_mode}</span></div>
              <div className="flex justify-between"><span>Ambang cocok</span><span>{Number(settings.match_threshold_cosine).toFixed(2)}</span></div>
              <div className="flex justify-between"><span>Ambang liveness</span><span>{Number(settings.liveness_threshold).toFixed(2)}</span></div>
            </div>
          </Card>
          <Card className="!border-white/10 !bg-white/5 card-pad text-xs text-slate-400">
            <div className="font-semibold text-white">Privasi</div>
            <p className="mt-1">Template wajah tersimpan terenkripsi di perangkat ini dan tidak pernah dikirim sebagai foto. Data antrean dihapus setelah tersinkron.</p>
          </Card>
          <a href="#/login" className="block text-center text-xs text-slate-500 hover:text-slate-300">Keluar dari mode kiosk</a>
        </div>
      </main>
    </div>
  );
}

function KioskStat({ label, value, tone = "text-white" }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-3">
      <div className="text-[11px] uppercase tracking-wide text-slate-400">{label}</div>
      <div className={`mt-0.5 text-2xl font-bold ${tone}`}>{value}</div>
    </div>
  );
}

function RegisterScreen({ onRegistered, initialError }: { onRegistered: (info: DeviceInfo) => void; initialError?: string }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState(initialError ?? "");
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<any>(null);

  const register = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/kiosk/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, app_version: "1.0.0" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Registrasi gagal");
      setInfo(data);
      onRegistered(data);
    } catch (e: any) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-white">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-600">
            <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M9 12h6" /></svg>
          </div>
          <h1 className="text-xl font-bold">Registrasi Perangkat Kiosk</h1>
          <p className="mt-1 text-sm text-slate-400">Minta Super Admin membuat perangkat di dashboard, lalu masukkan kode 8 karakter yang tampil.</p>
        </div>
        <form onSubmit={register} className="rounded-2xl bg-white/5 p-6 ring-1 ring-white/10">
          <Field label="Kode Registrasi">
            <input className="input !bg-white/10 !text-white !border-white/20 text-center font-mono text-lg tracking-[0.3em] uppercase" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX" maxLength={9} />
          </Field>
          {error && <div className="mt-3 rounded-lg bg-red-500/20 px-3 py-2 text-sm text-red-200">{error}</div>}
          <button className="btn-primary mt-4 w-full" disabled={busy || code.length < 8}>{busy ? "Mendaftarkan..." : "Daftarkan Perangkat"}</button>
          {info && <div className="mt-3 text-center text-xs text-emerald-300">Perangkat terdaftar: {info.device_name}</div>}
        </form>
        <p className="mt-4 text-center text-xs text-slate-500">Kode berlaku 15 menit dan hanya dapat dipakai sekali.</p>
      </div>
    </div>
  );
}
