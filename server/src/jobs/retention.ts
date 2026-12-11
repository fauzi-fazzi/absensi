/** Retensi & pembersihan otomatis (NFR-SEC-03/06, FR-OFF-09). */
import { all, get, run, settingNum, update } from "../db/index.ts";
import { unlinkSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { UPLOAD_DIR } from "../config.ts";
import { audit } from "../lib/audit.ts";
import { cleanupNonces } from "../routes/helpers.ts";
import { cleanupLivenessChallenges } from "../lib/liveness.ts";

export function runRetentionOnce() {
  cleanupNonces();
  cleanupLivenessChallenges();

  // 1) Hapus bukti scan (thumbnail) yang melewati masa retensi
  const evidenceDays = settingNum("retention_scan_evidence_days") || 60;
  const cutoff = new Date(Date.now() - evidenceDays * 86400000).toISOString();
  const old = all<{ id: number; evidence_ref: string }>(
    "SELECT id, evidence_ref FROM scan_attempts WHERE evidence_ref IS NOT NULL AND event_time < ?", cutoff,
  );
  for (const row of old) {
    const path = join(UPLOAD_DIR, row.evidence_ref);
    try { if (existsSync(path)) unlinkSync(path); } catch { /* abaikan */ }
    run("UPDATE scan_attempts SET evidence_ref = NULL WHERE id = ?", row.id);
  }

  // 1b) Bukti frame absensi mobile yang melewati masa retensi
  const oldLogEvidence = all<{ id: number; evidence_ref: string }>(
    "SELECT id, evidence_ref FROM attendance_logs WHERE evidence_ref IS NOT NULL AND event_time < ?", cutoff,
  );
  for (const row of oldLogEvidence) {
    const path = join(UPLOAD_DIR, row.evidence_ref);
    try { if (existsSync(path)) unlinkSync(path); } catch { /* abaikan */ }
    run("UPDATE attendance_logs SET evidence_ref = NULL WHERE id = ?", row.id);
  }

  // 2) Template karyawan resign (default 30 hari)
  const templateDays = settingNum("retention_template_resign_days") || 30;
  const resignCutoff = new Date(Date.now() - templateDays * 86400000).toISOString();
  const resigned = all<any>(
    `SELECT e.id, e.name FROM employees e
     WHERE e.status = 'resigned' AND e.enrollment_status != 'not_enrolled'
       AND e.updated_at < ?`, resignCutoff,
  );
  for (const emp of resigned) {
    run("DELETE FROM face_templates WHERE employee_id = ?", emp.id);
    update("employees", emp.id, { enrollment_status: "not_enrolled" });
    audit({ actorType: "system", actorName: "retention-job", action: "enrollment.template_deleted_retention", objectType: "employee", objectId: emp.id, detail: { reason: `resign > ${templateDays} hari` } });
  }

  // 2b) Foto referensi enrollment (verifikasi HRD & review duplikat) melewati retensi
  const enrollThumbs = all<{ id: number; review_thumb_ref: string }>(
    `SELECT ft.id, ft.review_thumb_ref FROM face_templates ft
     LEFT JOIN employees e ON e.id = ft.employee_id
     WHERE ft.review_thumb_ref IS NOT NULL
       AND ft.created_at < ? AND (ft.is_active = 0 OR e.status != 'active')`, cutoff,
  );
  for (const row of enrollThumbs) {
    const path = join(UPLOAD_DIR, row.review_thumb_ref);
    try { if (existsSync(path)) unlinkSync(path); } catch { /* abaikan */ }
    run("UPDATE face_templates SET review_thumb_ref = NULL WHERE id = ?", row.id);
  }

  // 3) Bersihkan file export lama (> 7 hari)
  const exportDir = join(UPLOAD_DIR, "exports");
  if (existsSync(exportDir)) {
    for (const f of readdirSync(exportDir)) {
      const p = join(exportDir, f);
      try {
        if (Date.now() - statSync(p).mtimeMs > 7 * 86400000) unlinkSync(p);
      } catch { /* abaikan */ }
    }
  }

  // 4) Audit log retensi minimal 1 tahun - tidak dihapus otomatis (NFR-SEC-09)
  return { evidence_cleaned: old.length + oldLogEvidence.length, templates_deleted: resigned.length };
}

export function startRetentionJob(intervalMs = 3600_000) {
  const timer = setInterval(() => {
    try {
      const result = runRetentionOnce();
      if (result.evidence_cleaned || result.templates_deleted) {
        console.log("[retention]", result);
      }
    } catch (e) {
      console.error("[retention] error:", e);
    }
  }, intervalMs);
  timer.unref?.();
  return timer;
}
