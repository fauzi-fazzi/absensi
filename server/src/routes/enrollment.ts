/** Enrollment wajah: consent, template, quality gate, deteksi duplikasi (FR-ENR). */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { all, get, insert, run, settingNum, setting, tx, update } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { decryptEmbedding, encryptEmbedding, l2normalize } from "../lib/crypto.ts";
import { employeeBrief, getEmployeeOr404, matchTemplates, parseEmbedding, saveProfilePhoto, saveReviewThumb, notifyManagement, notifyUser, invalidateTemplateCache } from "./helpers.ts";
import { canViewEmployee, requireRole, requireSuperadmin } from "../lib/rbac.ts";
import { guardSelfAction } from "../lib/sod.ts";
import { fileUrl } from "../lib/files.ts";
import { config, UPLOAD_DIR } from "../config.ts";
import { publish } from "../lib/events.ts";
import { unlinkSync } from "node:fs";
import { join } from "node:path";

export const enrollmentRoutes = new Router();

function deleteUpload(ref: string | null | undefined) {
  if (!ref) return;
  try { unlinkSync(join(UPLOAD_DIR, ref)); } catch { /* file mungkin sudah hilang */ }
}

const CONSENT_DOCUMENT = {
  version: "v1.0-2026-10",
  title: "Persetujuan Pemrosesan Data Biometrik Wajah",
  updated_at: "2026-10-04",
  summary: [
    "Saya menyetujui pemrosesan data biometrik wajah saya (berupa template/embedding matematis, bukan foto) untuk keperluan absensi kehadiran.",
    "Saya memahami tujuan pemrosesan, dasar hukum, dan hak saya sebagai subjek data sesuai UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi (UU PDP).",
    "Saya memahami bahwa data wajah disimpan dalam bentuk template terenkripsi (AES-256), tidak dapat direkonstruksi kembali menjadi foto wajah, dan tidak dibagikan kepada pihak ketiga tanpa dasar hukum.",
    "Satu foto referensi kecil dari frame pendaftaran dapat disimpan terbatas untuk verifikasi visual HRD dan penanganan indikasi duplikat, dengan masa retensi terbatas.",
    "Saya memahami bahwa saya dapat mengajukan akses, koreksi, pembaruan, atau penghapusan data wajah melalui HRD atau portal privasi, dan dapat mencabut persetujuan ini kapan saja.",
    "Karyawan yang menolak atau tidak dapat menggunakan pengenalan wajah berhak atas alternatif absensi yang dikontrol HRD sesuai kebijakan perusahaan.",
  ],
  retention: "Template karyawan nonaktif dihapus sesuai kebijakan retensi (default 30 hari setelah resign).",
  contact: "Data Protection Officer: dpo@contohsejahtera.co.id",
};

enrollmentRoutes.get("/api/enrollment/consent-document", async (ctx) => {
  return ctx.json({
    document: {
      ...CONSENT_DOCUMENT,
      version: setting("consent_document_version"),
      retention: `Template karyawan nonaktif dihapus maksimal ${setting("retention_template_resign_days")} hari setelah resign (kebijakan dapat berubah).`,
    },
  });
}, { auth: "none" });

enrollmentRoutes.post("/api/enrollment/consent", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["employee_id", "document_version", "approved"]);
  const employeeId = Number(body.employee_id);
  if (ctx.user!.role !== "superadmin" && ctx.user!.employeeId !== employeeId) throw new HttpError(403, "Tidak dapat memberikan consent untuk karyawan lain.", "forbidden");
  getEmployeeOr404(employeeId);
  if (body.approved !== true) {
    audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "consent.declined", objectType: "employee", objectId: employeeId, ip: ctx.ip });
    return ctx.json({ ok: false, message: "Persetujuan ditolak. Enrollment tidak dapat dilanjutkan. HRD akan menawarkan alternatif absensi." }, 422);
  }
  const id = insert("consents", {
    employee_id: employeeId,
    document_version: String(body.document_version),
    approved_at: new Date().toISOString(),
    device_info: body.device_info ? String(body.device_info).slice(0, 300) : null,
    ip: ctx.ip,
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "consent.approved", objectType: "employee", objectId: employeeId, detail: { consent_id: id, version: body.document_version }, ip: ctx.ip });
  return ctx.json({ ok: true, consent_id: id, approved_at: new Date().toISOString() }, 201);
}, { auth: "user", rate: 30 });

function activeConsent(employeeId: number) {
  return get<any>(
    "SELECT * FROM consents WHERE employee_id = ? AND revoked_at IS NULL ORDER BY approved_at DESC LIMIT 1", employeeId,
  );
}

enrollmentRoutes.get("/api/enrollment/status/:employeeId", async (ctx) => {
  const employeeId = Number(ctx.params.employeeId);
  if (ctx.user!.role !== "superadmin" && ctx.user!.employeeId !== employeeId) throw new HttpError(403, "Akses ditolak", "forbidden");
  if (!canViewEmployee(ctx.user!, employeeId)) throw new HttpError(403, "Akses ditolak", "forbidden");
  const employee = getEmployeeOr404(employeeId);
  const consent = activeConsent(employeeId);
  const templates = all<any>(
    "SELECT id, model_version, quality_score, is_active, created_at, deactivated_at, review_thumb_ref, dup_candidate_id, dup_score FROM face_templates WHERE employee_id = ? ORDER BY created_at DESC", employeeId,
  );
  const held = templates.filter((t) => !t.is_active);
  const faceView = fileUrl(employee.photo_ref)
    ?? fileUrl(templates.find((t) => t.is_active && t.review_thumb_ref)?.review_thumb_ref);
  return ctx.json({
    employee: employeeBrief(employee),
    consent: consent ? { id: consent.id, version: consent.document_version, approved_at: consent.approved_at } : null,
    templates: templates.map((t) => ({
      ...t,
      embedding_available: false,
      review_thumb_url: fileUrl(t.review_thumb_ref),
    })),
    face_view_url: faceView,
    held_for_review: held.length,
    can_enroll: !!consent && employee.status === "active",
  });
}, { auth: "user", roles: ["hrd", "superadmin", "manager", "employee", "security"] });

enrollmentRoutes.post("/api/enrollment/templates", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["employee_id", "embeddings"]);
  const employeeId = Number(body.employee_id);
  if (ctx.user!.role !== "superadmin" && ctx.user!.employeeId !== employeeId) throw new HttpError(403, "Hanya dapat mendaftarkan wajah sendiri", "forbidden");
  const employee = getEmployeeOr404(employeeId);
  if (employee.status !== "active") throw new HttpError(422, "Karyawan tidak aktif.", "inactive_employee");

  const consent = activeConsent(employeeId);
  if (!consent) throw new HttpError(403, "Persetujuan biometrik belum diberikan. Enrollment diblokir (FR-ENR-01).", "consent_required");

  const rawFrames: any[] = Array.isArray(body.embeddings) ? body.embeddings : [];
  const minFrames = settingNum("enrollment_min_frames") || 5;
  const minQuality = settingNum("enrollment_min_quality") || 50;
  const frames = rawFrames
    .map((f: any) => ({
      embedding: parseEmbedding(f?.embedding ?? f),
      quality: Number(f?.quality ?? body.quality_score ?? 0),
      pose: String(f?.pose ?? "frontal"),
    }))
    .filter((f): f is { embedding: number[]; quality: number; pose: string } => !!f.embedding && f.embedding.length === 128);

  if (frames.length < minFrames) {
    throw new HttpError(422, `Minimal ${minFrames} frame berkualitas diperlukan (diterima ${frames.length}). Ulangi pengambilan.`, "insufficient_frames");
  }
  const lowQuality = frames.filter((f) => f.quality < minQuality);
  if (lowQuality.length) {
    throw new HttpError(422, `Terdapat ${lowQuality.length} frame di bawah ambang kualitas (${minQuality}). Ulangi frame tersebut.`, "quality_gate_failed", { rejected_poses: lowQuality.map((f) => f.pose) });
  }

  // Deteksi duplikasi terhadap seluruh database (FR-ENR-06)
  const reviewThumbRef = saveReviewThumb(employeeId, body.review_thumb);
  const dupThreshold = settingNum("duplicate_threshold_cosine");
  for (const f of frames) {
    const matches = matchTemplates(f.embedding, { onlyEnrolled: false });
    const top = matches.find((m) => m.employee_id !== employeeId);
    if (top && top.score >= dupThreshold) {
      const masked = `${top.name.slice(0, 2)}***`;
      const heldIds = tx(() => {
        const out: number[] = [];
        for (const fr of frames) {
          out.push(insert("face_templates", {
            employee_id: employeeId,
            embedding_encrypted: encryptEmbedding(l2normalize(fr.embedding)),
            model_version: String(body.model_version ?? config.modelVersion),
            quality_score: fr.quality,
            consent_id: consent.id,
            is_active: 0,
            review_thumb_ref: reviewThumbRef,
            dup_candidate_id: top.employee_id,
            dup_score: Number(top.score.toFixed(4)),
          }));
        }
        update("employees", employeeId, { enrollment_status: "pending_review", updated_at: new Date().toISOString() });
        return out;
      });
      audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "enrollment.duplicate_held", objectType: "employee", objectId: employeeId, detail: { templates: heldIds.length, candidate: top.employee_id, score: Number(top.score.toFixed(4)) }, ip: ctx.ip });
      invalidateTemplateCache();
      notifyManagement(employeeId, "Enrollment ditahan: kemungkinan duplikat", `Template wajah baru mirip dengan karyawan lain (${masked}, skor ${(top.score * 100).toFixed(1)}%). Perlu review Super Admin.`, "warning", "#/enrollment-review");
      // Review duplikat hanya dapat diputuskan Super Admin.
      for (const u of all<{ id: number }>("SELECT id FROM users WHERE role = 'superadmin' AND is_active = 1")) {
        notifyUser(u.id, "Enrollment ditahan: kemungkinan duplikat",
          `${employee.name} (${employee.nip}) mirip dengan ${masked} (skor ${(top.score * 100).toFixed(1)}%). Menunggu review Anda.`,
          "warning", "#/enrollment-review");
      }
      return ctx.json({
        status: "held",
        reason: "duplicate_suspected",
        candidate: { name: masked, employee_id: top.employee_id, score: top.score },
        message: "Kemiripan wajah dengan karyawan lain terdeteksi. Enrollment ditahan untuk review Super Admin.",
      }, 202);
    }
  }

  const avgQuality = frames.reduce((a, f) => a + f.quality, 0) / frames.length;
  const txResult = tx(() => {
    // Nonaktifkan template lama, lalu hapus permanen setelah template baru aktif (FR-ENR-08)
    const old = all<{ id: number }>("SELECT id FROM face_templates WHERE employee_id = ? AND is_active = 1", employeeId);
    if (old.length) run("UPDATE face_templates SET is_active = 0, deactivated_at = ? WHERE employee_id = ? AND is_active = 1", new Date().toISOString(), employeeId);
    const ids: number[] = [];
    for (const f of frames) {
      ids.push(insert("face_templates", {
        employee_id: employeeId,
        embedding_encrypted: encryptEmbedding(l2normalize(f.embedding)),
        model_version: String(body.model_version ?? config.modelVersion),
        quality_score: f.quality,
        consent_id: consent.id,
        is_active: 1,
        review_thumb_ref: reviewThumbRef,
      }));
    }
    for (const o of old) run("DELETE FROM face_templates WHERE id = ?", o.id);
    update("employees", employeeId, { enrollment_status: "enrolled", updated_at: new Date().toISOString() });
    return ids;
  });

  let photoRef: string | null = null;
  if (body.profile_photo && body.photo_consent === true) photoRef = saveProfilePhoto(employeeId, body.profile_photo);

  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "enrollment.completed", objectType: "employee", objectId: employeeId, detail: { templates: txResult.length, avg_quality: Number(avgQuality.toFixed(1)), model_version: body.model_version ?? config.modelVersion, photo_saved: !!photoRef, consent_id: consent.id, source: body.source === "video_batch" ? "video_batch" : "live" }, ip: ctx.ip });
  invalidateTemplateCache();
  publish("enrollment", { employee_id: employeeId, name: employee.name, action: "enrolled" }, ["kiosk", "admin"]);

  return ctx.json({
    status: "enrolled",
    templates: txResult.length,
    quality_score: Number(avgQuality.toFixed(1)),
    profile_photo_url: fileUrl(photoRef),
    message: `Enrollment berhasil. ${txResult.length} template tersimpan (rata-rata kualitas ${avgQuality.toFixed(0)}/100).`,
  }, 201);
}, { auth: "user", rate: 30 });

/** Review HRD untuk enrollment yang ditahan karena duplikat (FR-ENR-06). */
enrollmentRoutes.post("/api/enrollment/review/:employeeId", async (ctx) => {
  requireSuperadmin(ctx.user);
  const employeeId = Number(ctx.params.employeeId);
  guardSelfAction(ctx.user!, employeeId, "memproses review enrollment wajah", ctx.ip);
  const body = await ctx.body();
  requireFields(body, ["decision"]);
  const held = all<any>("SELECT id, review_thumb_ref FROM face_templates WHERE employee_id = ? AND is_active = 0 AND deactivated_at IS NULL", employeeId);
  if (!held.length) throw new HttpError(404, "Tidak ada template tertahan untuk karyawan ini.", "not_found");
  if (body.decision === "approve") {
    tx(() => {
      const now = new Date().toISOString();
      // Nonaktifkan template lama yang aktif, aktifkan template tertahan, lalu hapus permanen template lama
      run("UPDATE face_templates SET is_active = 0, deactivated_at = ? WHERE employee_id = ? AND is_active = 1", now, employeeId);
      for (const h of held) run("UPDATE face_templates SET is_active = 1, deactivated_at = NULL WHERE id = ?", h.id);
      run("DELETE FROM face_templates WHERE employee_id = ? AND is_active = 0 AND deactivated_at IS NOT NULL", employeeId);
      update("employees", employeeId, { enrollment_status: "enrolled", updated_at: new Date().toISOString() });
    });
    audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "enrollment.review_approved", objectType: "employee", objectId: employeeId, detail: { templates: held.length, comment: body.comment ?? null }, ip: ctx.ip });
    invalidateTemplateCache();
    return ctx.json({ ok: true, status: "enrolled" });
  }
  // reject
  tx(() => {
    for (const h of held) { run("DELETE FROM face_templates WHERE id = ?", h.id); deleteUpload(h.review_thumb_ref); }
    const activeCount = get<{ n: number }>("SELECT COUNT(*) n FROM face_templates WHERE employee_id = ? AND is_active = 1", employeeId)?.n ?? 0;
    update("employees", employeeId, { enrollment_status: activeCount ? "enrolled" : "not_enrolled", updated_at: new Date().toISOString() });
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "enrollment.review_rejected", objectType: "employee", objectId: employeeId, detail: { comment: body.comment ?? null }, ip: ctx.ip });
  invalidateTemplateCache();
  return ctx.json({ ok: true, status: "rejected" });
}, { auth: "user" });

/** Daftar template tertahan untuk review, lengkap dengan perbandingan visual kandidat (FR-ENR-06). */
enrollmentRoutes.get("/api/enrollment/review", async (ctx) => {
  requireSuperadmin(ctx.user);
  const rows = all<any>(
    `SELECT e.id employee_id, e.nip, e.name, e.photo_ref, COUNT(ft.id) held_count, MAX(ft.created_at) last_at,
            MAX(ft.review_thumb_ref) thumb_ref, MAX(ft.dup_candidate_id) candidate_id, MAX(ft.dup_score) dup_score
     FROM face_templates ft JOIN employees e ON e.id = ft.employee_id
     WHERE ft.is_active = 0 AND ft.deactivated_at IS NULL
     GROUP BY e.id ORDER BY last_at DESC`,
  );
  const items = rows.map((r) => {
    let candidate: any = null;
    if (r.candidate_id) {
      const c = get<any>("SELECT id, nip, name, photo_ref, department_id FROM employees WHERE id = ?", r.candidate_id);
      if (c) {
        const cThumb = get<any>(
          "SELECT review_thumb_ref FROM face_templates WHERE employee_id = ? AND is_active = 1 AND review_thumb_ref IS NOT NULL ORDER BY created_at DESC LIMIT 1",
          r.candidate_id,
        );
        candidate = {
          id: c.id,
          nip: c.nip,
          name: c.name,
          score: r.dup_score ?? null,
          face_url: fileUrl(c.photo_ref) ?? fileUrl(cThumb?.review_thumb_ref),
        };
      }
    }
    return {
      ...r,
      photo_url: fileUrl(r.photo_ref),
      thumb_url: fileUrl(r.thumb_ref) ?? fileUrl(r.photo_ref),
      candidate,
    };
  });
  return ctx.json({ items });
}, { auth: "user" });

/** Nonaktifkan / hapus template (FR-ENR-08). */
enrollmentRoutes.delete("/api/enrollment/templates/:employeeId", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const employeeId = Number(ctx.params.employeeId);
  guardSelfAction(ctx.user!, employeeId, "menghapus/menonaktifkan template wajah", ctx.ip);
  const mode = ctx.query.get("mode") === "deactivate" ? "deactivate" : "delete";
  const thumbs = all<any>("SELECT DISTINCT review_thumb_ref FROM face_templates WHERE employee_id = ? AND review_thumb_ref IS NOT NULL", employeeId).map((r) => r.review_thumb_ref);
  const count = get<{ n: number }>("SELECT COUNT(*) n FROM face_templates WHERE employee_id = ?", employeeId)?.n ?? 0;
  if (!count) throw new HttpError(404, "Tidak ada template untuk karyawan ini.", "not_found");
  if (mode === "delete") {
    tx(() => {
      run("DELETE FROM face_templates WHERE employee_id = ?", employeeId);
      update("employees", employeeId, { enrollment_status: "not_enrolled", updated_at: new Date().toISOString() });
    });
    for (const t of thumbs) deleteUpload(t);
  } else {
    run("UPDATE face_templates SET is_active = 0, deactivated_at = ? WHERE employee_id = ?", new Date().toISOString(), employeeId);
    update("employees", employeeId, { enrollment_status: "not_enrolled", updated_at: new Date().toISOString() });
  }
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: mode === "delete" ? "enrollment.template_deleted" : "enrollment.template_deactivated", objectType: "employee", objectId: employeeId, detail: { templates: count }, ip: ctx.ip });
  invalidateTemplateCache();
  publish("enrollment", { employee_id: employeeId, action: "removed" }, ["kiosk", "admin"]);
  return ctx.json({ ok: true, mode, templates: count });
}, { auth: "user" });

/** Metadata template (tanpa embedding - NFR-SEC-04). */
enrollmentRoutes.get("/api/enrollment/templates/:employeeId", async (ctx) => {
  const employeeId = Number(ctx.params.employeeId);
  if (ctx.user!.role !== "superadmin" && ctx.user!.employeeId !== employeeId) throw new HttpError(403, "Akses ditolak", "forbidden");
  if (!canViewEmployee(ctx.user!, employeeId)) throw new HttpError(403, "Akses ditolak", "forbidden");
  const rows = all<any>(
    `SELECT ft.id, ft.model_version, ft.quality_score, ft.is_active, ft.created_at, ft.deactivated_at, ft.review_thumb_ref,
            c.document_version, c.approved_at
     FROM face_templates ft LEFT JOIN consents c ON c.id = ft.consent_id
     WHERE ft.employee_id = ? ORDER BY ft.created_at DESC`,
    Number(ctx.params.employeeId),
  );
  return ctx.json({ items: rows.map((r) => ({ ...r, review_thumb_url: fileUrl(r.review_thumb_ref) })) });
}, { auth: "user" });

/** Cabut consent (hak subjek data - US-E06/E09). */
enrollmentRoutes.post("/api/enrollment/consent/revoke", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["employee_id"]);
  const employeeId = Number(body.employee_id);
  if (ctx.user!.role !== "superadmin" && ctx.user!.employeeId !== employeeId) throw new HttpError(403, "Akses ditolak", "forbidden");
  const consent = activeConsent(employeeId);
  if (!consent) throw new HttpError(404, "Tidak ada consent aktif.", "not_found");
  tx(() => {
    run("UPDATE consents SET revoked_at = ? WHERE id = ?", new Date().toISOString(), consent.id);
    run("UPDATE face_templates SET is_active = 0, deactivated_at = ? WHERE employee_id = ? AND is_active = 1", new Date().toISOString(), employeeId);
    update("employees", employeeId, { enrollment_status: "not_enrolled", updated_at: new Date().toISOString() });
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "consent.revoked", objectType: "employee", objectId: employeeId, ip: ctx.ip });
  invalidateTemplateCache();
  return ctx.json({ ok: true, message: "Consent dicabut dan template wajah dinonaktifkan. HRD akan menawarkan alternatif absensi." });
}, { auth: "user" });
