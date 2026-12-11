/** Helper bersama untuk route: DTO, notifikasi, pencocokan template, scan log. */
import { all, get, insert, settingNum, run } from "../db/index.ts";
import { base64ToEmbedding, cosineSimilarity, decryptEmbedding, l2normalize } from "../lib/crypto.ts";
import { HttpError } from "../lib/http.ts";
import { writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { UPLOAD_DIR } from "../config.ts";
import { localDate } from "../lib/time.ts";
import { fileUrl } from "../lib/files.ts";

export function employeeProfileUrl(employeeId: number, photoRef: string | null | undefined): string | null {
  return fileUrl(photoRef);
}

export function employeeBrief(row: any) {
  if (!row) return null;
  return {
    id: row.id,
    nip: row.nip,
    name: row.name,
    email: row.email,
    phone: row.phone ?? null,
    position: row.position,
    department_id: row.department_id,
    department_name: row.department_name ?? null,
    manager_id: row.manager_id,
    status: row.status,
    enrollment_status: row.enrollment_status,
    join_date: row.join_date ?? null,
    photo_url: employeeProfileUrl(row.id, row.photo_ref),
  };
}

export const EMPLOYEE_SELECT = `
  SELECT e.*, d.name AS department_name, d.code AS department_code
  FROM employees e LEFT JOIN departments d ON d.id = e.department_id`;

export function getEmployeeOr404(id: number): any {
  const row = get<any>(`${EMPLOYEE_SELECT} WHERE e.id = ?`, id);
  if (!row) throw new HttpError(404, "Karyawan tidak ditemukan", "not_found");
  return row;
}

/* ------------------------------- Notifikasi ------------------------------ */

export function notifyUser(userId: number, title: string, body?: string, type = "info", link?: string) {
  try {
    insert("notifications", { user_id: userId, title, body: body ?? null, type, link: link ?? null });
  } catch (e) { console.error("[notify]", e); }
}

export function notifyEmployee(employeeId: number, title: string, body?: string, type = "info", link?: string) {
  const user = get<{ id: number }>("SELECT id FROM users WHERE employee_id = ?", employeeId);
  if (user) notifyUser(user.id, title, body, type, link);
}

/** Beri tahu manajer langsung + seluruh HRD. */
export function notifyManagement(employeeId: number, title: string, body?: string, type = "warning", link?: string) {
  const emp = get<any>("SELECT manager_id, department_id FROM employees WHERE id = ?", employeeId);
  const targets = new Set<number>();
  if (emp?.manager_id) {
    const mgr = get<{ id: number }>("SELECT id FROM users WHERE employee_id = ? AND is_active = 1", emp.manager_id);
    if (mgr) targets.add(mgr.id);
  }
  for (const u of all<{ id: number }>("SELECT id FROM users WHERE role = 'hrd' AND is_active = 1")) targets.add(u.id);
  for (const id of targets) notifyUser(id, title, body, type, link);
}

/* --------------------------- Pencocokan wajah --------------------------- */

export type MatchCandidate = { employee_id: number; name: string; nip: string; score: number; template_id: number };

type CachedTemplate = { template_id: number; employee_id: number; name: string; nip: string; status: string; vector: number[] };
let templateCache: { at: number; rows: CachedTemplate[] } | null = null;
const TEMPLATE_CACHE_MS = Number(process.env.TEMPLATE_CACHE_MS || 30_000);

export function invalidateTemplateCache(): void {
  templateCache = null;
}

function activeTemplates(): CachedTemplate[] {
  if (templateCache && Date.now() - templateCache.at < TEMPLATE_CACHE_MS) return templateCache.rows;
  const rows = all<any>(
    `SELECT ft.id template_id, ft.embedding_encrypted, ft.employee_id, e.name, e.nip, e.status
     FROM face_templates ft JOIN employees e ON e.id = ft.employee_id
     WHERE ft.is_active = 1`,
  );
  const out: CachedTemplate[] = [];
  for (const row of rows) {
    try {
      out.push({
        template_id: row.template_id, employee_id: row.employee_id, name: row.name, nip: row.nip,
        status: row.status, vector: decryptEmbedding(row.embedding_encrypted),
      });
    } catch (e) { console.error("[match] gagal dekripsi template", row.template_id, e); }
  }
  templateCache = { at: Date.now(), rows: out };
  return out;
}

/**
 * Pencocokan 1:N di server (FR-ATT-01/06, FR-LIV-06).
 * Embedding template di-cache agar scan berulang tidak mendekripsi semua template.
 */
export function matchTemplates(embedding: number[], opts: { locationId?: number | null; employeeId?: number | null; onlyEnrolled?: boolean } = {}): MatchCandidate[] {
  const query = l2normalize(embedding);
  let rows = activeTemplates();
  if (opts.onlyEnrolled !== false) rows = rows.filter((r) => r.status === "active");
  if (opts.employeeId) rows = rows.filter((r) => r.employee_id === opts.employeeId);
  if (opts.locationId) {
    // Semantik sama dengan query lama: tanpa penugasan lokasi = boleh di mana saja;
    // dengan penugasan = hanya lokasi yang ditugaskan.
    const assignedAny = new Set(all<{ employee_id: number }>("SELECT DISTINCT employee_id FROM employee_locations").map((r) => r.employee_id));
    const assignedLoc = new Set(all<{ employee_id: number }>("SELECT employee_id FROM employee_locations WHERE location_id = ?", opts.locationId).map((r) => r.employee_id));
    rows = rows.filter((r) => !assignedAny.has(r.employee_id) || assignedLoc.has(r.employee_id));
  }
  return rows
    .map((r) => ({ employee_id: r.employee_id, name: r.name, nip: r.nip, score: cosineSimilarity(query, r.vector), template_id: r.template_id }))
    .sort((a, b) => b.score - a.score);
}

/** Embedding dari body request (array atau base64 float32). */
export function parseEmbedding(body: any): number[] | null {
  if (!body) return null;
  if (Array.isArray(body) && body.length >= 64) return body.map(Number);
  if (typeof body === "string") {
    try {
      const arr = base64ToEmbedding(body);
      if (arr.length >= 64) return arr;
    } catch { /* ignore */ }
  }
  return null;
}

/* ------------------------------- Scan log -------------------------------- */

export function logScanAttempt(params: {
  deviceId?: number | null; employeeId?: number | null; locationId?: number | null;
  result: "accepted" | "rejected" | "gray_zone" | "no_face" | "locked";
  failReason?: string | null; matchScore?: number | null; livenessScore?: number | null;
  livenessMode?: string | null; eventTime?: string; evidenceRef?: string | null;
  lat?: number | null; lng?: number | null; gpsAccuracy?: number | null;
}) {
  try {
    insert("scan_attempts", {
      device_id: params.deviceId ?? null,
      employee_id: params.employeeId ?? null,
      location_id: params.locationId ?? null,
      result: params.result,
      fail_reason: params.failReason ?? null,
      match_score: params.matchScore ?? null,
      liveness_score: params.livenessScore ?? null,
      liveness_mode: params.livenessMode ?? null,
      lat: params.lat ?? null,
      lng: params.lng ?? null,
      gps_accuracy: params.gpsAccuracy ?? null,
      event_time: params.eventTime ?? new Date().toISOString(),
      evidence_ref: params.evidenceRef ?? null,
    });
  } catch (e) { console.error("[scan-log]", e); }
}

function extFromMime(mime: string): string {
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  return "jpg";
}

/** Simpan bukti scan ringkas (thumbnail base64, maks 200KB) - FR-ATT-06. Format WebP/JPEG. */
export function saveEvidence(base64: string | undefined, prefix: string): string | null {
  if (!base64 || typeof base64 !== "string") return null;
  let data: string | null = null;
  let ext = "jpg";
  const m = base64.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (m) {
    data = m[2];
    ext = extFromMime(m[1]);
  } else if (/^[A-Za-z0-9+/=]+$/.test(base64)) {
    data = base64;
  }
  if (!data) return null;
  const buf = Buffer.from(data, "base64");
  if (buf.length > 200 * 1024) return null;
  const name = `evidence/${prefix}-${Date.now()}.${ext}`;
  writeFileSync(join(UPLOAD_DIR, name), buf);
  return name;
}

/** Simpan foto referensi enrollment (kecil, untuk verifikasi visual HRD & review duplikat). */
export function saveReviewThumb(employeeId: number, base64: string | undefined): string | null {
  if (!base64 || typeof base64 !== "string") return null;
  const m = base64.match(/^data:image\/(jpeg|png|webp);base64,(.+)$/);
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > 300 * 1024) return null;
  const name = `enrollment/${employeeId}-${Date.now()}.${extFromMime(m[1])}`;
  writeFileSync(join(UPLOAD_DIR, name), buf);
  return name;
}

/** Simpan foto profil (FR-ENR-05, opsional dengan consent). Format WebP/JPEG. */
export function saveProfilePhoto(employeeId: number, base64: string | undefined): string | null {
  if (!base64 || typeof base64 !== "string") return null;
  const m = base64.match(/^data:image\/(jpeg|png|webp);base64,(.+)$/);
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > 1.5 * 1024 * 1024) return null;
  const old = get<{ photo_ref: string | null }>("SELECT photo_ref FROM employees WHERE id = ?", employeeId)?.photo_ref ?? null;
  const name = `profiles/${employeeId}.${extFromMime(m[1])}`;
  writeFileSync(join(UPLOAD_DIR, name), buf);
  run("UPDATE employees SET photo_ref=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", name, employeeId);
  if (old && old !== name) {
    try { unlinkSync(join(UPLOAD_DIR, old)); } catch { /* file lama mungkin sudah hilang */ }
  }
  return name;
}

/* --------------------------- Kunci percobaan gagal ---------------------- */

/** Alasan yang dihitung sebagai kegagalan verifikasi wajah (anti brute-force).
 *  Kegagalan non-biometrik (geofence, duplikat, belum enroll, dsb.) TIDAK
 *  mengunci akun agar karyawan tidak terkunci hanya karena salah lokasi. */
const BIOMETRIC_FAIL_REASONS = ["face_mismatch", "other_employee_face", "server_reverify_failed", "face_not_recognized"];

/** FR-ATT-10: batasi percobaan gagal beruntun. */
export function checkFailedLock(deviceId?: number | null, employeeId?: number | null): { locked: boolean; count: number; retryAfterSec: number } {
  const limit = settingNum("failed_attempt_lock") || 5;
  const mins = settingNum("failed_attempt_lock_min") || 5;
  const since = new Date(Date.now() - mins * 60000).toISOString();
  const rows = all<{ event_time: string }>(
    `SELECT event_time FROM scan_attempts
     WHERE result = 'rejected' AND fail_reason IN (${BIOMETRIC_FAIL_REASONS.map(() => "?").join(",")})
       AND event_time >= ? AND (device_id = ? OR (? IS NULL AND employee_id = ?))
     ORDER BY event_time DESC`,
    ...BIOMETRIC_FAIL_REASONS, since, deviceId ?? -1, deviceId ?? null, employeeId ?? -1,
  );
  const count = rows.length;
  let retryAfterSec = 0;
  if (count >= limit) {
    // Lock terbuka saat kegagalan tertua (di antara `limit` terbaru) keluar dari jendela waktu.
    const unlockIdx = Math.min(count - limit, count - 1);
    const unlockAt = Date.parse(rows[unlockIdx].event_time) + mins * 60000;
    retryAfterSec = Math.max(1, Math.ceil((unlockAt - Date.now()) / 1000));
  }
  return { locked: count >= limit, count, retryAfterSec };
}

/* ------------------------------- Nonce ---------------------------------- */

/** FR NFR-SEC-12: cegah replay request. */
export function consumeNonce(nonce: string | undefined): void {
  if (!nonce) return;
  const expires = new Date(Date.now() + 10 * 60000).toISOString();
  try {
    insert("used_nonces", { nonce, expires_at: expires });
  } catch {
    throw new HttpError(409, "Permintaan duplikat terdeteksi (nonce sudah dipakai).", "replay_detected");
  }
}

export function cleanupNonces() {
  run("DELETE FROM used_nonces WHERE expires_at < ?", new Date().toISOString());
}

/* ------------------------------- Lain-lain ------------------------------- */

export function todayLocal(tz: string, at: Date | string = new Date()): string {
  return localDate(at, tz);
}

export function workMinutesBetween(inTime: string, outTime: string, breakMin = 0): number {
  let mins = Math.round((Date.parse(outTime) - Date.parse(inTime)) / 60000);
  if (mins > breakMin && breakMin > 0) mins -= breakMin;
  return Math.max(0, mins);
}
