/** Helper bersama untuk route: DTO, notifikasi, pencocokan template, scan log. */
import { all, get, insert, settingNum, run } from "../db/index.ts";
import { base64ToEmbedding, cosineSimilarity, decryptEmbedding, l2normalize } from "../lib/crypto.ts";
import { HttpError } from "../lib/http.ts";
import { writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { UPLOAD_DIR } from "../config.ts";
import { localDate } from "../lib/time.ts";

export function employeeProfileUrl(employeeId: number, photoRef: string | null | undefined): string | null {
  return photoRef ? `/uploads/${photoRef}` : null;
}

export function employeeBrief(row: any) {
  if (!row) return null;
  return {
    id: row.id,
    nip: row.nip,
    name: row.name,
    email: row.email,
    position: row.position,
    department_id: row.department_id,
    department_name: row.department_name ?? null,
    manager_id: row.manager_id,
    status: row.status,
    enrollment_status: row.enrollment_status,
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

/**
 * Pencocokan 1:N di server (FR-ATT-01/06, FR-LIV-06).
 * Cosine similarity pada embedding L2-normalized.
 */
export function matchTemplates(embedding: number[], opts: { locationId?: number | null; employeeId?: number | null; onlyEnrolled?: boolean } = {}): MatchCandidate[] {
  const query = l2normalize(embedding);
  const conds: string[] = ["ft.is_active = 1"];
  const params: any[] = [];
  if (opts.employeeId) { conds.push("ft.employee_id = ?"); params.push(opts.employeeId); }
  if (opts.onlyEnrolled !== false) conds.push("e.status = 'active'");
  if (opts.locationId) {
    conds.push(`(NOT EXISTS (SELECT 1 FROM employee_locations el WHERE el.employee_id = e.id)
      OR EXISTS (SELECT 1 FROM employee_locations el WHERE el.employee_id = e.id AND el.location_id = ?))`);
    params.push(opts.locationId);
  }
  const rows = all<any>(
    `SELECT ft.id template_id, ft.embedding_encrypted, ft.employee_id, e.name, e.nip
     FROM face_templates ft JOIN employees e ON e.id = ft.employee_id
     WHERE ${conds.join(" AND ")}`,
    ...params,
  );
  const candidates: MatchCandidate[] = [];
  for (const row of rows) {
    try {
      const emb = decryptEmbedding(row.embedding_encrypted);
      candidates.push({ employee_id: row.employee_id, name: row.name, nip: row.nip, score: cosineSimilarity(query, emb), template_id: row.template_id });
    } catch (e) { console.error("[match] gagal dekripsi template", row.template_id, e); }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates;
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

/** FR-ATT-10: batasi percobaan gagal beruntun. */
export function checkFailedLock(deviceId?: number | null, employeeId?: number | null): { locked: boolean; count: number } {
  const limit = settingNum("failed_attempt_lock");
  const mins = settingNum("failed_attempt_lock_min");
  const since = new Date(Date.now() - mins * 60000).toISOString();
  const row = get<{ n: number }>(
    `SELECT COUNT(*) n FROM scan_attempts
     WHERE result = 'rejected' AND event_time >= ? AND (device_id = ? OR (? IS NULL AND employee_id = ?))`,
    since, deviceId ?? -1, deviceId ?? null, employeeId ?? -1,
  );
  const count = row?.n ?? 0;
  return { locked: count >= limit, count };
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
