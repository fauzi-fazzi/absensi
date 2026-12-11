/** Sinkronisasi offline kiosk: batch log absensi dengan idempotency + validasi ulang server (FR-OFF-03..06). */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { all, get, insert, run, settingNum, update } from "../db/index.ts";
import { signPayload } from "../lib/crypto.ts";
import { assertNoDuplicate, computeStatus, employeeTimezone } from "../lib/attendance.ts";
import { audit } from "../lib/audit.ts";
import { publish } from "../lib/events.ts";
import { localDate } from "../lib/time.ts";
import { getEmployeeOr404, logScanAttempt, notifyManagement } from "./helpers.ts";
import { isPayrollLocked } from "../lib/payroll.ts";

export const syncRoutes = new Router();

syncRoutes.post("/api/sync/attendance", async (ctx) => {
  const raw = await ctx.raw();
  const signature = ctx.headers.get("x-signature") ?? "";
  const device = ctx.device!;
  const secret = get<{ signing_secret: string }>("SELECT signing_secret FROM devices WHERE id = ?", device.deviceId)?.signing_secret;
  if (!secret) throw new HttpError(401, "Perangkat tidak memiliki signing secret. Registrasi ulang diperlukan.", "unregistered_device");
  const expected = signPayload(secret, raw);
  if (signature !== expected) {
    audit({ actorType: "device", actorName: device.name, action: "sync.invalid_signature", objectType: "device", objectId: device.deviceId, ip: ctx.ip });
    throw new HttpError(401, "Tanda tangan batch tidak valid.", "invalid_signature");
  }

  const body = await ctx.body();
  requireFields(body, ["logs"]);
  const logs: any[] = Array.isArray(body.logs) ? body.logs.slice(0, settingNum("sync_batch_max") || 200) : [];
  if (body.batch_id && typeof body.batch_id === "string") {
    const already = get<any>("SELECT id FROM attendance_logs WHERE idempotency_key = ?", `batch:${body.batch_id}`);
    // batch ditandai lewat log pertama bila seluruh batch sudah pernah diproses
  }

  const results: any[] = [];
  const inserted: any[] = [];
  const driftRejectMin = settingNum("clock_drift_reject_min");
  const offlineMaxAgeH = settingNum("offline_max_age_hours");
  const livenessThreshold = settingNum("liveness_threshold");
  const serverNow = new Date();

  for (const log of logs) {
    const idem = String(log?.idempotency_key ?? "").slice(0, 100);
    const respond = (result: any) => results.push({ idempotency_key: idem, ...result });
    if (!idem) { respond({ ok: false, reason: "missing_idempotency_key" }); continue; }

    const existing = get<any>("SELECT id FROM attendance_logs WHERE idempotency_key = ?", idem);
    if (existing) { respond({ ok: true, duplicate: true, attendance_id: existing.id }); continue; }

    const employeeId = Number(log.employee_id);
    if (!employeeId || !log.type || !log.event_time) { respond({ ok: false, reason: "invalid_fields" }); continue; }
    const employee = get<any>("SELECT id, name, status, enrollment_status FROM employees WHERE id = ?", employeeId);
    if (!employee) { respond({ ok: false, reason: "employee_not_found" }); continue; }
    if (employee.status !== "active") {
      logScanAttempt({ deviceId: device.deviceId, employeeId, result: "rejected", failReason: "inactive_employee_offline", eventTime: log.event_time, lat: log.lat ?? null, lng: log.lng ?? null, gpsAccuracy: log.gps_accuracy ?? null });
      respond({ ok: false, reason: "inactive_employee" }); continue;
    }

    const eventTime = new Date(String(log.event_time));
    if (Number.isNaN(eventTime.getTime())) { respond({ ok: false, reason: "invalid_event_time" }); continue; }
    const tz = employeeTimezone(employeeId);
    const flags: string[] = ["offline_sync"];

    // Integritas waktu (FR-OFF-06)
    const futureDriftMin = (eventTime.getTime() - serverNow.getTime()) / 60000;
    if (futureDriftMin > driftRejectMin) flags.push("clock_ahead");
    const ageHours = (serverNow.getTime() - eventTime.getTime()) / 3600000;
    if (ageHours > offlineMaxAgeH) flags.push("too_old");
    if (log.monotonic_offset != null && Math.abs(Number(log.monotonic_offset)) > driftRejectMin * 60000) flags.push("monotonic_mismatch");
    if (log.liveness_score == null || Number(log.liveness_score) < livenessThreshold) flags.push("liveness_low_offline");

    const type = log.type === "out" ? "out" : "in";
    try {
      assertNoDuplicate(employeeId, type, eventTime, { allowReview: true });
    } catch (e) {
      respond({ ok: false, reason: "duplicate" }); continue;
    }

    const st = computeStatus({ employeeId, type, eventTime, tz });
    const workDate = type === "in" ? localDate(eventTime, tz) : (get<any>(
      `SELECT work_date FROM attendance_logs WHERE employee_id = ? AND type='in' AND event_time <= ? ORDER BY event_time DESC LIMIT 1`,
      employeeId, eventTime.toISOString())?.work_date ?? localDate(eventTime, tz));
    if (isPayrollLocked(workDate)) {
      respond({ ok: false, reason: "payroll_locked" });
      continue;
    }
    let status = st.status;
    let notes = `flags:${flags.join(",")}${st.note ? ` | ${st.note}` : ""}`;
    if (flags.length && !["leave", "holiday"].includes(status)) status = "pending_review";

    const id = insert("attendance_logs", {
      employee_id: employeeId, type, event_time: eventTime.toISOString(), server_time: serverNow.toISOString(),
      work_date: workDate, device_id: device.deviceId, location_id: device.locationId,
      lat: log.lat ?? null, lng: log.lng ?? null, gps_accuracy: log.gps_accuracy ?? null,
      match_score: log.match_score ?? null, liveness_score: log.liveness_score ?? null,
      liveness_mode: log.liveness_mode ?? null,
      status, source: "offline", idempotency_key: idem,
      late_minutes: st.late_minutes, early_leave_minutes: st.early_leave_minutes,
      overtime_minutes: st.overtime_minutes, work_minutes: st.work_minutes, notes,
    });
    inserted.push({ id, employeeId, employeeName: employee.name, type, status, flags });
    respond({ ok: true, attendance_id: id, status, flags });
  }

  const okCount = results.filter((r) => r.ok).length;
  update("devices", device.deviceId, {
    last_sync_at: serverNow.toISOString(),
    last_seen_at: serverNow.toISOString(),
    pending_queue: Number.isFinite(Number(body.pending_queue)) ? Number(body.pending_queue) : 0,
  });
  if (inserted.length) {
    for (const item of inserted) publish("attendance", { employee_id: item.employeeId, employee_name: item.employeeName, type: item.type, status: item.status, source: "offline" }, ["admin"]);
    const flagged = inserted.filter((i) => i.flags.length && i.status === "pending_review");
    if (flagged.length) {
      notifyManagement(0, "Log offline perlu review", `${flagged.length} log absensi offline dari kiosk #${device.deviceId} ditandai perlu review: ${flagged.slice(0, 5).map((f) => `${f.employeeName} (${f.flags.join("/")})`).join("; ")}`, "warning", "#/anomalies");
    }
    audit({ actorType: "device", actorName: device.name, action: "sync.batch_processed", objectType: "device", objectId: device.deviceId, detail: { total: logs.length, accepted: okCount, flagged: flagged.length }, ip: ctx.ip });
  }

  return ctx.json({
    ok: true,
    server_time: serverNow.toISOString(),
    results,
    accepted: okCount,
    rejected: logs.length - okCount,
  });
}, { auth: "device", rate: 120 });
