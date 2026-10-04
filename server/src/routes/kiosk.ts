/** Endpoint kiosk: registrasi perangkat, bootstrap template, heartbeat (FR-OFF-01/07/08/10). */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { all, get, run, setting, settingNum, update } from "../db/index.ts";
import { randomToken, sha256, decryptEmbedding, embeddingToBase64 } from "../lib/crypto.ts";
import { audit } from "../lib/audit.ts";

export const kioskRoutes = new Router();

/* ------------------------------ Registrasi ------------------------------- */

kioskRoutes.post("/api/kiosk/register", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["code"]);
  const codeHash = sha256(String(body.code).trim());
  const row = get<any>(
    `SELECT dc.*, d.name device_name, d.type device_type, d.location_id, l.name location_name
     FROM device_codes dc JOIN devices d ON d.id = dc.device_id
     LEFT JOIN locations l ON l.id = d.location_id
     WHERE dc.code_hash = ?`, codeHash,
  );
  if (!row || row.used_at || Date.parse(row.expires_at) < Date.now()) {
    throw new HttpError(401, "Kode registrasi tidak valid atau kedaluwarsa.", "invalid_code");
  }
  if (row.device_type !== "kiosk") throw new HttpError(422, "Perangkat ini bukan kiosk.", "invalid_device");
  const deviceToken = randomToken(36);
  const signingSecret = randomToken(32);
  run("UPDATE device_codes SET used_at = ? WHERE code_hash = ?", new Date().toISOString(), codeHash);
  update("devices", row.device_id, {
    token_hash: sha256(deviceToken),
    signing_secret: signingSecret,
    status: "active",
    app_version: body.app_version ? String(body.app_version).slice(0, 50) : null,
    last_seen_at: new Date().toISOString(),
    wipe_requested: 0,
  });
  audit({ actorType: "device", actorName: row.device_name, action: "device.registered", objectType: "device", objectId: row.device_id, detail: { location: row.location_name, app_version: body.app_version ?? null }, ip: ctx.ip });
  return ctx.json({
    device_id: row.device_id,
    device_name: row.device_name,
    location_id: row.location_id,
    location_name: row.location_name,
    device_token: deviceToken,
    signing_secret: signingSecret,
    server_time: new Date().toISOString(),
  }, 201);
}, { auth: "none", rate: 20 });

/* ------------------------------- Bootstrap ------------------------------- */

kioskRoutes.get("/api/kiosk/bootstrap", async (ctx) => {
  const device = ctx.device!;
  const since = Number(ctx.query.get("since") || 0);
  const locationId = device.locationId;
  const now = new Date();

  // Karyawan aktif ter-enroll yang berhak di lokasi perangkat (FR-ENR-11, FR-OFF-07)
  const employees = all<any>(
    `SELECT e.id, e.nip, e.name, e.photo_ref, e.updated_at, e.enrollment_status, d.name AS department_name
     FROM employees e LEFT JOIN departments d ON d.id = e.department_id
     WHERE e.status = 'active' AND e.enrollment_status = 'enrolled'
       AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM employee_locations el WHERE el.employee_id = e.id)
            OR EXISTS (SELECT 1 FROM employee_locations el WHERE el.employee_id = e.id AND el.location_id = ?))
     ORDER BY e.name`,
    locationId, locationId,
  );
  const templates = all<any>(
    `SELECT ft.employee_id, ft.embedding_encrypted, ft.model_version, ft.quality_score, ft.created_at,
            e.name, e.nip, e.photo_ref
     FROM face_templates ft JOIN employees e ON e.id = ft.employee_id
     WHERE ft.is_active = 1 AND e.status = 'active' AND e.enrollment_status = 'enrolled'
       AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM employee_locations el WHERE el.employee_id = e.id)
            OR EXISTS (SELECT 1 FROM employee_locations el WHERE el.employee_id = e.id AND el.location_id = ?))`,
    locationId, locationId,
  );

  const version = Math.max(
    ...employees.map((e) => Date.parse(e.updated_at) || 0),
    ...templates.map((t) => Date.parse(t.created_at) || 0),
    0,
  );

  const payload: any = {
    server_time: now.toISOString(),
    version,
    device: { id: device.deviceId, name: device.name, location_id: locationId, wipe_requested: false },
    settings: {
      match_threshold_cosine: Number(setting("match_threshold_cosine")),
      gray_zone_low_cosine: Number(setting("gray_zone_low_cosine")),
      liveness_threshold: Number(setting("liveness_threshold")),
      liveness_mode: setting("liveness_mode"),
      duplicate_window_min: Number(setting("duplicate_window_min")),
      kiosk_gray_zone_action: setting("kiosk_gray_zone_action"),
      offline_max_age_hours: Number(setting("offline_max_age_hours")),
      sync_batch_max: Number(setting("sync_batch_max")),
      clock_drift_reject_min: Number(setting("clock_drift_reject_min")),
      company_name: setting("company_name"),
    },
  };

  if (since && since >= version) {
    return ctx.json({ unchanged: true, version, server_time: payload.server_time });
  }
  if (since && since < version) {
    // Delta: hanya perubahan sejak `since` (FR-OFF-07)
    const changed = employees.filter((e) => !since || Date.parse(e.updated_at) > since);
    const removed = all<{ id: number }>(
      `SELECT id FROM employees WHERE status != 'active' AND updated_at > ?`, new Date(since).toISOString(),
    ).map((r) => r.id);
    payload.delta = true;
    payload.employees = changed.map((e) => ({
      id: e.id, nip: e.nip, name: e.name, department_name: e.department_name,
      photo_url: e.photo_ref ? `/uploads/${e.photo_ref}` : null,
    }));
    payload.templates = templates
      .filter((t) => changed.some((c) => c.id === t.employee_id))
      .map((t) => ({
        employee_id: t.employee_id,
        name: t.name,
        nip: t.nip,
        photo_url: t.photo_ref ? `/uploads/${t.photo_ref}` : null,
        embedding: safeEmbedding(t),
        model_version: t.model_version,
        quality_score: t.quality_score,
      }));
    payload.removed_employee_ids = removed;
    return ctx.json(payload);
  }

  payload.delta = false;
  payload.employees = employees.map((e) => ({
    id: e.id, nip: e.nip, name: e.name, department_name: e.department_name,
    photo_url: e.photo_ref ? `/uploads/${e.photo_ref}` : null,
  }));
  payload.templates = templates.map((t) => ({
    employee_id: t.employee_id,
    name: t.name,
    nip: t.nip,
    photo_url: t.photo_ref ? `/uploads/${t.photo_ref}` : null,
    embedding: safeEmbedding(t),
    model_version: t.model_version,
    quality_score: t.quality_score,
  }));
  payload.shifts = all<any>("SELECT id, name, start_time, end_time, tolerance_min, break_min, crosses_midnight, timezone FROM shifts WHERE is_active = 1");
  payload.holidays = all<any>("SELECT date, name FROM holidays WHERE date >= ? ORDER BY date LIMIT 90", now.toISOString().slice(0, 10));
  payload.last_logs = all<any>(
    `SELECT employee_id, type, event_time, work_date FROM attendance_logs
     WHERE event_time >= ? ORDER BY event_time DESC LIMIT 2000`,
    new Date(now.getTime() - 24 * 3600 * 1000).toISOString(),
  );
  payload.pending_sync = all<any>(
    `SELECT COUNT(*) n FROM attendance_logs WHERE device_id = ? AND source = 'offline' AND status = 'pending_review'`, device.deviceId,
  )[0]?.n ?? 0;

  update("devices", device.deviceId, { template_version: version, last_seen_at: now.toISOString() });
  return ctx.json(payload);
}, { auth: "device", rate: 60 });

function safeEmbedding(t: any): string {
  try { return embeddingToBase64(decryptEmbedding(t.embedding_encrypted)); }
  catch { return ""; }
}

/* ------------------------------- Heartbeat ------------------------------- */

kioskRoutes.post("/api/kiosk/heartbeat", async (ctx) => {
  const body = await ctx.body().catch(() => ({} as any));
  const deviceId = ctx.device!.deviceId;
  const device = get<any>("SELECT * FROM devices WHERE id = ?", deviceId);
  const updateData: any = {
    last_seen_at: new Date().toISOString(),
    app_version: body.app_version ? String(body.app_version).slice(0, 50) : device.app_version,
    pending_queue: Number.isFinite(Number(body.pending_queue)) ? Math.max(0, Number(body.pending_queue)) : device.pending_queue,
    camera_health: body.camera_health ? String(body.camera_health).slice(0, 100) : device.camera_health,
  };
  update("devices", deviceId, updateData);
  const wipe = !!device.wipe_requested;
  if (wipe) {
    update("devices", deviceId, { wipe_requested: 0 });
    audit({ actorType: "device", actorName: device.name, action: "device.remote_wipe_ack", objectType: "device", objectId: deviceId, ip: ctx.ip });
  }
  return ctx.json({
    ok: true,
    server_time: new Date().toISOString(),
    wipe_requested: wipe,
    pending_queue_server_side: device.pending_queue,
    config_version: setting("consent_document_version"),
  });
}, { auth: "device", rate: 120 });
