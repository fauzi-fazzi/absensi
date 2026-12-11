/**
 * Face engine on-device (FR-OFF-02): deteksi wajah, landmark, embedding 128-d,
 * quality gate, passive liveness (heuristik), active liveness (tantangan acak),
 * dan pencocokan 1:N dengan cosine similarity.
 *
 * Model: face-api.js (TinyFaceDetector + FaceLandmark68 + FaceRecognition) di-cache service worker
 * agar kiosk tetap berfungsi offline.
 */
declare global {
  interface Window { faceapi: any; __faceapiLoading?: Promise<void> }
}

export const MODEL_URL = "/models/face-api";

export async function loadFaceEngine(onProgress?: (msg: string) => void): Promise<any> {
  if (!window.faceapi) {
    onProgress?.("Memuat mesin pengenalan wajah...");
    window.__faceapiLoading ??= new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "/vendor/face-api.min.js";
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Gagal memuat face-api.js. Periksa koneksi lalu muat ulang."));
      document.head.appendChild(s);
    });
    await window.__faceapiLoading;
  }
  const f = window.faceapi;
  if (!f.__faceLoaded) {
    // @vladmandic/face-api memakai API `nets.*.loadFromUri()`.
    // Fallback ke fungsi lama face-api.js bila tersedia.
    if (f.nets?.tinyFaceDetector?.loadFromUri) {
      onProgress?.("Memuat model deteksi wajah...");
      await f.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
      onProgress?.("Memuat model landmark...");
      await f.nets.faceLandmark68Net.loadFromUri(MODEL_URL);
      onProgress?.("Memuat model pengenalan wajah...");
      await f.nets.faceRecognitionNet.loadFromUri(MODEL_URL);
    } else if (typeof f.loadTinyFaceDetectorModel === "function" && typeof f.loadFaceLandmark68Net === "function") {
      onProgress?.("Memuat model deteksi wajah...");
      await f.loadTinyFaceDetectorModel(MODEL_URL);
      onProgress?.("Memuat model landmark...");
      await f.loadFaceLandmark68Net(MODEL_URL);
      onProgress?.("Memuat model pengenalan wajah...");
      await f.loadFaceRecognitionNet(MODEL_URL);
    } else {
      throw new Error("Versi face-api.js tidak dikenali: API pemuatan model tidak ditemukan. Muat ulang halaman; bila tetap gagal, bersihkan cache.");
    }
    f.__faceLoaded = true;
    onProgress?.("Mesin siap");
  }
  return f;
}

export type FaceSample = {
  descriptor: number[];
  landmarkPositions: { x: number; y: number }[];
  box: { x: number; y: number; width: number; height: number };
  score: number;
  time: number;
};

export async function detectFace(video: HTMLVideoElement, opts: { inputSize?: number; scoreThreshold?: number } = {}): Promise<FaceSample | null> {
  const f = window.faceapi;
  if (!f || video.readyState < 2 || !video.videoWidth) return null;
  const res = await f
    .detectSingleFace(video, new f.TinyFaceDetectorOptions({ inputSize: opts.inputSize ?? 416, scoreThreshold: opts.scoreThreshold ?? 0.45 }))
    .withFaceLandmarks()
    .withFaceDescriptor();
  if (!res) return null;
  const det = res.detection;
  return {
    descriptor: Array.from(res.descriptor as Float32Array),
    landmarkPositions: res.landmarks.positions.map((p: any) => ({ x: p.x, y: p.y })),
    box: { x: det.box.x, y: det.box.y, width: det.box.width, height: det.box.height },
    score: det.score,
    time: performance.now(),
  };
}

/* ------------------------------ Frame metrics ----------------------------- */

function faceCanvas(video: HTMLVideoElement, box: { x: number; y: number; width: number; height: number }, size = 64): { data: Uint8ClampedArray; ctx: CanvasRenderingContext2D; canvas: HTMLCanvasElement } | null {
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const vw = video.videoWidth, vh = video.videoHeight;
  const x = Math.max(0, box.x), y = Math.max(0, box.y);
  const w = Math.min(vw - x, box.width), h = Math.min(vh - y, box.height);
  if (w <= 4 || h <= 4) return null;
  ctx.drawImage(video, x, y, w, h, 0, 0, size, size);
  return { data: ctx.getImageData(0, 0, size, size).data, ctx, canvas };
}

export type QualityResult = {
  score: number;
  issues: string[];
  metrics: { brightness: number; sharpness: number; sizeRatio: number; yaw: number; pitch: number; centerOffset: number; glare: number };
};

export function assessQuality(video: HTMLVideoElement, sample: FaceSample): QualityResult {
  const issues: string[] = [];
  let score = 100;
  const sizeRatio = sample.box.width / (video.videoWidth || 1);
  const center = { x: sample.box.x + sample.box.width / 2, y: sample.box.y + sample.box.height / 2 };
  const frameCenter = { x: video.videoWidth / 2, y: video.videoHeight / 2 };
  const centerOffset = Math.hypot(center.x - frameCenter.x, center.y - frameCenter.y) / (video.videoWidth || 1);

  let brightness = 128, sharpness = 100, glare = 0;
  const fc = faceCanvas(video, sample.box, 64);
  if (fc) {
    const { data } = fc;
    let sum = 0, sumSq = 0, white = 0, n = 0;
    const gray = new Float32Array(64 * 64);
    for (let i = 0; i < data.length; i += 4) {
      const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      gray[n] = l; sum += l; sumSq += l * l;
      if (l > 245) white++;
      n++;
    }
    brightness = sum / n;
    glare = white / n;
    // Laplacian variance
    let lapSum = 0, lapSq = 0, lapN = 0;
    for (let y = 1; y < 63; y++) {
      for (let x = 1; x < 63; x++) {
        const v = gray[y * 64 + x] * 4 - gray[(y - 1) * 64 + x] - gray[(y + 1) * 64 + x] - gray[y * 64 + x - 1] - gray[y * 64 + x + 1];
        lapSum += v; lapSq += v * v; lapN++;
      }
    }
    sharpness = lapSq / lapN - (lapSum / lapN) ** 2;
  }

  const lm = sample.landmarkPositions;
  const eyeL = avgPoint(lm, 36, 41), eyeR = avgPoint(lm, 42, 47);
  const nose = lm[30];
  const interEye = Math.max(1, Math.hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y));
  const yaw = (nose.x - (eyeL.x + eyeR.x) / 2) / interEye;
  const pitch = (nose.y - (eyeL.y + eyeR.y) / 2) / interEye;

  // Size
  if (sizeRatio < 0.16) { issues.push("Terlalu jauh — mendekatlah ke kamera"); score -= 40; }
  else if (sizeRatio < 0.22) { issues.push("Sedikit mendekat"); score -= 12; }
  // Brightness
  if (brightness < 45) { issues.push("Terlalu gelap — cari cahaya yang lebih terang"); score -= 35; }
  else if (brightness < 65) { issues.push("Pencahayaan kurang"); score -= 12; }
  if (brightness > 235) { issues.push("Terlalu terang / silau"); score -= 25; }
  // Sharpness
  if (sharpness < 18) { issues.push("Gambar tidak fokus — tahan posisi"); score -= 30; }
  else if (sharpness < 40) { issues.push("Gambar sedikit buram"); score -= 10; }
  // Pose
  if (Math.abs(yaw) > 0.18) { issues.push("Hadapkan wajah lurus ke kamera"); score -= 25; }
  if (pitch > 0.85) { issues.push("Angkat sedikit wajah Anda"); score -= 20; }
  if (pitch < 0.1) { issues.push("Turunkan sedikit wajah Anda"); score -= 15; }
  // Posisi
  if (centerOffset > 0.22) { issues.push("Posisikan wajah di tengah bingkai"); score -= 15; }
  // Glare
  if (glare > 0.3) { issues.push("Pantulan cahaya terdeteksi — hindari lampu tepat di belakang"); score -= 15; }

  return { score: Math.max(0, Math.min(100, Math.round(score))), issues, metrics: { brightness, sharpness, sizeRatio, yaw, pitch, centerOffset, glare } };
}

function avgPoint(lm: { x: number; y: number }[], a: number, b: number) {
  let x = 0, y = 0;
  for (let i = a; i <= b; i++) { x += lm[i].x; y += lm[i].y; }
  const n = b - a + 1;
  return { x: x / n, y: y / n };
}

/* ----------------------------- Passive liveness ---------------------------- */

/** FFT radix-2 in-place (re, im). */
function fft1d(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j], ui = im[i + j];
        const vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ur + vr; im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

/** Analisis spektral frekuensi tinggi (indikasi moiré layar) dari wajah. */
function moireEnergy(video: HTMLVideoElement, box: { x: number; y: number; width: number; height: number }): number {
  const fc = faceCanvas(video, box, 64);
  if (!fc) return 0;
  const { data } = fc;
  const N = 64;
  const re = new Float64Array(N * N), im = new Float64Array(N * N);
  let mean = 0;
  for (let i = 0; i < N * N; i++) mean += data[i * 4];
  mean /= N * N;
  for (let i = 0; i < N * N; i++) re[i] = data[i * 4] - mean;
  // FFT 2D: baris lalu kolom
  const rowRe = new Float64Array(N), rowIm = new Float64Array(N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) { rowRe[x] = re[y * N + x]; rowIm[x] = 0; }
    fft1d(rowRe, rowIm);
    for (let x = 0; x < N; x++) { re[y * N + x] = rowRe[x]; im[y * N + x] = rowIm[x]; }
  }
  const colRe = new Float64Array(N), colIm = new Float64Array(N);
  for (let x = 0; x < N; x++) {
    for (let y = 0; y < N; y++) { colRe[y] = re[y * N + x]; colIm[y] = im[y * N + x]; }
    fft1d(colRe, colIm);
    for (let y = 0; y < N; y++) { re[y * N + x] = colRe[y]; im[y * N + x] = colIm[y]; }
  }
  let total = 0, peak = 0;
  const isLow = (y: number, x: number) => (y < 6 || y > N - 6) && (x < 6 || x > N - 6);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (isLow(y, x)) continue;
      const mag = Math.hypot(re[y * N + x], im[y * N + x]);
      total += mag;
      if (mag > peak) peak = mag;
    }
  }
  return total > 0 ? peak / total : 0;
}

export type LivenessFrame = { sample: FaceSample; time: number };

/**
 * Passive liveness (FR-LIV-01): skor 0..1 dari analisis multi-frame.
 * Heuristik MVP — target produksi: MiniFASNet/PAD terlatih (lihat docs).
 */
export function passiveLivenessScore(frames: LivenessFrame[], video: HTMLVideoElement): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  if (frames.length < 4) return { score: 0.5, reasons: ["data_kurang"] };
  let score = 1;

  // 0) Durasi sampling: foto diam yang diproses cepat (< 1,2 detik) dicurigai.
  const spanMs = frames[frames.length - 1].time - frames[0].time;
  if (spanMs < 1200) { score -= 0.3; reasons.push("durasi_sampling_pendek"); }

  // 1) Mikro-gerakan alami (bukan diam total seperti foto ditempel)
  let motion = 0;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1].sample.landmarkPositions[30];
    const b = frames[i].sample.landmarkPositions[30];
    motion += Math.hypot(b.x - a.x, b.y - a.y);
  }
  motion /= frames.length - 1;
  const motionNorm = motion / (frames[frames.length - 1].sample.box.width || 100);
  if (motionNorm < 0.006) { score -= 0.35; reasons.push("micro_motion_rendah"); }
  if (motionNorm > 0.12) { score -= 0.15; reasons.push("gerakan_berlebih"); }

  // 2) Variasi frame (foto statis di layar menghasilkan variasi sangat rendah pada tekstur)
  const last = frames[frames.length - 1].sample;
  const moire = moireEnergy(video, last.box);
  if (moire > 0.16) { score -= 0.35; reasons.push("pola_periodik_layar"); }

  const q = assessQuality(video, last);
  if (q.metrics.glare > 0.32) { score -= 0.15; reasons.push("pantulan_berlebih"); }
  if (q.metrics.sharpness < 16) { score -= 0.2; reasons.push("tekstur_datar"); }
  if (q.metrics.brightness > 245) { score -= 0.2; reasons.push("exposure_berlebih"); }

  // 3) Kedipan terdeteksi dalam jendela (indikasi kuat manusia hidup)
  const blink = frames.some((f, i) => i > 0 && eyeAspectRatio(frames[i - 1].sample) > 0.22 && eyeAspectRatio(f.sample) < 0.17);
  if (blink) score += 0.1;

  return { score: Math.max(0, Math.min(1, score)), reasons };
}

export function eyeAspectRatio(sample: FaceSample): number {
  const lm = sample.landmarkPositions;
  const ear = (a: number, b: number, c: number, d: number, e: number, f: number) =>
    (Math.hypot(lm[b].x - lm[f].x, lm[b].y - lm[f].y) + Math.hypot(lm[c].x - lm[e].x, lm[c].y - lm[e].y)) /
    (2 * Math.max(1, Math.hypot(lm[a].x - lm[d].x, lm[a].y - lm[d].y)));
  return (ear(36, 37, 38, 39, 40, 41) + ear(42, 43, 44, 45, 46, 47)) / 2;
}

/** Metrik mulut untuk liveness alternatif (senyum / buka mulut). */
export function mouthMetrics(sample: FaceSample): { widthRatio: number; openRatio: number; cornerLift: number } {
  const lm = sample.landmarkPositions;
  const dist = (a: number, b: number) => Math.hypot(lm[a].x - lm[b].x, lm[a].y - lm[b].y);
  const eyeL = avgPoint(lm, 36, 41), eyeR = avgPoint(lm, 42, 47);
  const inter = Math.max(1, Math.hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y));
  const width = Math.max(1, dist(48, 54));
  const innerHeight = Math.max(dist(62, 66), dist(60, 64), dist(63, 65));
  const mouthCenterY = (lm[51].y + lm[57].y) / 2;
  const cornerY = (lm[48].y + lm[54].y) / 2;
  return {
    widthRatio: width / inter,
    openRatio: innerHeight / width,
    // Senyum mengangkat sudut mulut relatif terhadap tengah bibir.
    cornerLift: (mouthCenterY - cornerY) / inter,
  };
}

/**
 * Rasio yaw relatif terhadap tampilan yang di-mirror (video CSS scaleX(-1)).
 * Di frame mentah kamera, wajah yang menoleh ke kiri pengguna membuat hidung
 * bergeser ke kanan gambar; karena tampilan di-mirror, nilainya dinegasi agar
 * "tengok kiri" = negatif dan "tengok kanan" = positif sesuai yang dilihat pengguna.
 */
export function yawRatio(sample: FaceSample): number {
  const lm = sample.landmarkPositions;
  const eyeL = avgPoint(lm, 36, 41), eyeR = avgPoint(lm, 42, 47);
  const nose = lm[30];
  const inter = Math.max(1, Math.hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y));
  return -((nose.x - (eyeL.x + eyeR.x) / 2) / inter);
}

/** Estimasi pose (yaw/pitch) ternormalisasi jarak antar-mata. */
export function facePose(sample: FaceSample): { yaw: number; pitch: number } {
  const lm = sample.landmarkPositions;
  const eyeL = avgPoint(lm, 36, 41), eyeR = avgPoint(lm, 42, 47);
  const nose = lm[30];
  const inter = Math.max(1, Math.hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y));
  return {
    yaw: -((nose.x - (eyeL.x + eyeR.x) / 2) / inter),
    pitch: (nose.y - (eyeL.y + eyeR.y) / 2) / inter,
  };
}

/* ------------------------------ Active liveness ---------------------------- */

export type Challenge = { type: "blink" | "turn_left" | "turn_right"; label: string };
const CHALLENGE_POOL: Challenge[] = [
  { type: "blink", label: "Berkedip 1 kali" },
  { type: "turn_left", label: "Tengok ke kiri" },
  { type: "turn_right", label: "Tengok ke kanan" },
];

export function randomChallenges(count: number): Challenge[] {
  const pool = [...CHALLENGE_POOL];
  const out: Challenge[] = [];
  while (out.length < count && pool.length) {
    out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  }
  return out;
}

/** Sesi tantangan liveness acak (FR-LIV-02). */
export class LivenessSession {
  challenges: Challenge[];
  index = 0;
  done = false;
  startedAt = Date.now();
  private blinkPhase: "open" | "closed" = "open";
  private turnFrames = 0;

  constructor(count = 1) {
    this.challenges = randomChallenges(count);
  }

  get current(): Challenge | null {
    return this.challenges[this.index] ?? null;
  }

  update(sample: FaceSample): { passed: boolean; progress: number; hint: string } {
    if (this.done) return { passed: true, progress: 1, hint: "Selesai" };
    if (Date.now() - this.startedAt > 15_000) {
      // Waktu habis: acak ulang tantangan agar pengguna bisa mencoba lagi (FR-LIV-02)
      this.challenges = randomChallenges(this.challenges.length);
      this.index = 0;
      this.blinkPhase = "open";
      this.turnFrames = 0;
      this.startedAt = Date.now();
      return { passed: false, progress: 0, hint: "Waktu habis — tantangan diulang" };
    }
    const ch = this.current;
    if (!ch) { this.done = true; return { passed: true, progress: 1, hint: "Selesai" }; }
    const ear = eyeAspectRatio(sample);
    const yaw = yawRatio(sample);
    let ok = false;
    if (ch.type === "blink") {
      if (ear < 0.17) this.blinkPhase = "closed";
      else if (this.blinkPhase === "closed" && ear > 0.21) ok = true;
    } else {
      const target = ch.type === "turn_left" ? -1 : 1;
      const aligned = Math.sign(yaw) === target && Math.abs(yaw) > 0.13;
      this.turnFrames = aligned ? this.turnFrames + 1 : 0;
      if (this.turnFrames >= 2) ok = true;
    }
    if (ok) {
      this.index++;
      this.blinkPhase = "open";
      this.turnFrames = 0;
      if (this.index >= this.challenges.length) {
        this.done = true;
        return { passed: true, progress: 1, hint: "Verifikasi berhasil" };
      }
    }
    return { passed: false, progress: this.index / this.challenges.length, hint: this.current?.label ?? "" };
  }
}

/* -------------------------------- Matching -------------------------------- */

export function decodeEmbedding(base64: string): Float32Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
}

export function cosineSimilarityF(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  const d = Math.sqrt(na) * Math.sqrt(nb);
  return d ? dot / d : 0;
}

export type TemplateEntry = { employee_id: number; name: string; embedding: Float32Array };
export type MatchResult = { employee_id: number; name: string; score: number };

export function matchLocal(descriptor: ArrayLike<number>, templates: TemplateEntry[]): MatchResult[] {
  const out: MatchResult[] = templates.map((t) => ({ employee_id: t.employee_id, name: t.name, score: cosineSimilarityF(descriptor, t.embedding) }));
  out.sort((a, b) => b.score - a.score);
  return out;
}
