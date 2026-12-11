/**
 * Konfigurasi global FaceAttend.
 * Secret di-generate otomatis saat pertama kali dijalankan (mode demo/self-host).
 * Untuk produksi: set JWT_SECRET & BIOMETRIC_MASTER_KEY dari secret manager (NFR-SEC-01).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";

export const PROJECT_ROOT = resolve(import.meta.dir, "../..");
export const DATA_DIR = process.env.DATA_DIR ? resolve(process.env.DATA_DIR) : join(PROJECT_ROOT, "data");
export const DB_PATH = process.env.DB_PATH || join(DATA_DIR, "faceattend.db");
export const UPLOAD_DIR = join(DATA_DIR, "uploads");
export const WEB_DIST = join(PROJECT_ROOT, "web", "dist");
export const SECRET_FILE = join(DATA_DIR, ".secrets.json");

for (const d of [DATA_DIR, UPLOAD_DIR, join(UPLOAD_DIR, "profiles"), join(UPLOAD_DIR, "evidence"), join(UPLOAD_DIR, "enrollment"), join(UPLOAD_DIR, "leave"), join(UPLOAD_DIR, "exports")]) {
  if (!existsSync(d)) mkdirSync(d, { recursive: true });
}

type Secrets = { jwtSecret: string; masterKey: string };

const ENV = process.env.NODE_ENV || "development";
if (ENV === "production" && (!process.env.JWT_SECRET || !process.env.BIOMETRIC_MASTER_KEY)) {
  throw new Error(
    "[config] Produksi wajib menyetel JWT_SECRET dan BIOMETRIC_MASTER_KEY dari secret manager. " +
    "Jangan mengandalkan kunci otomatis di data/.secrets.json.",
  );
}

function loadSecrets(): Secrets {
  let stored: Partial<Secrets> = {};
  if (existsSync(SECRET_FILE)) {
    try { stored = JSON.parse(readFileSync(SECRET_FILE, "utf8")); } catch { stored = {}; }
  }
  const jwtSecret = process.env.JWT_SECRET || stored.jwtSecret || randomBytes(48).toString("base64url");
  const masterKey = process.env.BIOMETRIC_MASTER_KEY || stored.masterKey || randomBytes(32).toString("base64");
  if (!stored.jwtSecret || !stored.masterKey) {
    writeFileSync(SECRET_FILE, JSON.stringify({ jwtSecret, masterKey }, null, 2), { mode: 0o600 });
  }
  return { jwtSecret, masterKey };
}

const secrets = loadSecrets();

export const config = {
  port: Number(process.env.PORT || 8787),
  host: process.env.HOST || "0.0.0.0",
  env: ENV,
  timezone: process.env.APP_TIMEZONE || "Asia/Jakarta",
  jwtSecret: secrets.jwtSecret,
  masterKey: Buffer.from(secrets.masterKey, "base64"),
  accessTokenTtlSec: 15 * 60,
  refreshTokenTtlSec: 7 * 24 * 3600,
  deviceTokenTtlSec: 365 * 24 * 3600,
  rateLimitDisabled: process.env.DISABLE_RATE_LIMIT === "1",
  version: "1.0.0",
  modelVersion: "faceapi-128d-v1",
};

/** Default pengaturan sistem (FR-DSH/FR-LIV/FR-ATT) - dapat diubah Super Admin via /api/settings. */
export const DEFAULT_SETTINGS: Record<string, string> = {
  company_timezone: "Asia/Jakarta",
  enrollment_min_frames: "5",
  enrollment_min_quality: "50",
  match_threshold_cosine: "0.90",       // FR-ATT-04 (threshold atas) - dikalibrasi 2026-10: same-person >=0.95, cross-person 0.77-0.90
  gray_zone_low_cosine: "0.85",         // FR-ATT-05 (threshold bawah -> zona abu-abu, wajib scan ulang)
  duplicate_threshold_cosine: "0.94",   // FR-ENR-06
  liveness_threshold: "0.6",            // FR-LIV-05
  liveness_mode: "passive+active",        // passive | passive+active (FR-LIV-01/02)
  liveness_action: "auto",               // smile | blink | mouth_open | auto (acak per tantangan)
  liveness_second_opinion_rate: "0.05", // FR-LIV-06 sampling server-side
  gps_max_accuracy_m: "50",             // FR-GEO-03
  gps_max_speed_mps: "55",              // deteksi lompatan lokasi tak wajar (FR-GEO-04)
  duplicate_window_min: "2",            // FR-ATT-07
  failed_attempt_lock: "5",             // FR-ATT-10
  failed_attempt_lock_min: "5",
  clock_drift_reject_min: "10",         // FR-OFF-06
  offline_max_age_hours: "168",         // FR-OFF-09 (7 hari)
  overtime_min_minutes: "30",           // FR-ATT-08
  retention_scan_evidence_days: "60",   // NFR-SEC-03
  retention_template_resign_days: "30", // NFR-SEC-06
  leave_annual_quota: "12",             // FR-LVE-04
  consent_document_version: "v1.0-2026-10",
  kiosk_gray_zone_action: "rescan",     // rescan | pin
  company_name: "PT Amarilys Karisma Gemilang",
  company_address: "",
  public_url: "", // URL publik untuk QR surat (mis. https://absensi.perusahaan.co.id)
  sync_batch_max: "200",
  export_async_row_threshold: "2000",
  backup_retention_days: "14",
  role_permissions: "{}", // matriks izin peran (JSON), {} = pakai default
  allow_attendance_reset: "0", // mode uji; default MATI untuk produksi
  require_mfa_privileged: "0", // MFA tidak diwajibkan (fitur UI dinonaktifkan)
  login_max_failures: "5", // lockout login per akun setelah N kegagalan
  login_lock_minutes: "15", // durasi lockout akun
  require_liveness_challenge: "1", // mobile wajib token tantangan liveness dari server
  require_liveness_evidence: "1", // mobile wajib menyertakan bukti frame untuk audit
  company_code: "AKG", // kode perusahaan untuk nomor surat digital
};
