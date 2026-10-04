/** Absensi: scan, override, riwayat, log scan (FR-ATT). */
import { Router, HttpError, paginate, requireFields } from "../lib/http.ts";
import { all, get, insert, setting, settingNum } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { canViewEmployee, employeeScope, requireRole } from "../lib/rbac.ts";
import { assertNoDuplicate, computeStatus, determineType, employeeTimezone, leaveBalance } from "../lib/attendance.ts";
import { speedAnomaly, validateGeofence } from "../lib/geo.ts";
import { dailyRecap, employeeRef, monthlySummary, scopedEmployees } from "../lib/recap.ts";
import { localDate, toZoned } from "../lib/time.ts";
import { publish } from "../lib/events.ts";
import {
  EMPLOYEE_SELECT, checkFailedLock, consumeNonce, employeeBrief, getEmployeeOr404, logScanAttempt,
  matchTemplates, notifyEmployee, notifyManagement, parseEmbedding, saveEvidence,
} from "./helpers.ts";

export const attendanceRoutes = new Router();

function attendanceDto(log: any) {
  return {
    id: log.id,
    employee_id: log.employee_id,
    employee_name: log.employee_name ?? null,
    nip: log.nip ?? null,
    photo_url: log.photo_ref ? `/uploads/${log.photo_ref}` : null,
    type: log.type,
    event_time: log.event_time,
    server_time: log.server_time,
    work_date: log.work_date,
    status: log.status,
    source: log.source,
    match_score: log.match_score,
    liveness_score: log.liveness_score,
    liveness_mode: log.liveness_mode,
    late_minutes: log.late_minutes,
    early_leave_minutes: log.early_leave_minutes,
    overtime_minutes: log.overtime_minutes,
    work_minutes: log.work_minutes,
    lat: log.lat, lng: log.lng, gps_accuracy: log.gps_accuracy,
    location_name: log.location_name ?? null,
    device_name: log.device_name ?? null,
    notes: log.notes,
    override_reason: log.override_reason,
  };
}

function scanResponse(log: any, idempotent = false) {
  const tz = employeeTimezone(log.employee_id);
  const z = toZoned(log.event_time, tz);
  return {
    ok: true,
    idempotent,
    action: log.type,
    status: log.status,
    employee: { id: log.employee_id, name: log.employee_name, nip: log.nip, photo_url: log.photo_ref ? `/uploads/${log.photo_ref}` : null },
    event_time: log.event_time,
    server_time: log.server_time,
    local_date: z.date,
    local_time: z.time,
    late_minutes: log.late_minutes,
    early_leave_minutes: log.early_leave_minutes,
    overtime_minutes: log.overtime_minutes,
    work_minutes: log.work_minutes,
    message: log.notes ?? (log.type === "in" ? "Absen masuk tercatat" : "Absen pulang tercatat"),
    flags: log.notes?.startsWith("flags:") ? log.notes.slice(6).split(",") : [],
  };
}

/* --------------------------------- Scan ---------------------------------- */

attendanceRoutes.post("/api/attendance/scan", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["idempotency_key"]);
  const idem = String(body.idempotency_key).slice(0, 100);

  const existing = get<any>(
    `SELECT al.*, e.name AS employee_name, e.nip, e.photo_ref FROM attendance_logs al
     JOIN employees e ON e.id = al.employee_id WHERE al.idempotency_key = ?`, idem,
  );
  if (existing) return ctx.json(scanResponse(existing, true));

  const mode = ctx.device && body.mode !== "mobile" ? "kiosk" : (body.mode === "kiosk" && ctx.user?.role !== "employee" ? "kiosk" : "mobile");
  const eventTime = body.event_time ? new Date(String(body.event_time)) : new Date();
  if (Number.isNaN(eventTime.getTime())) throw new HttpError(422, "event_time tidak valid.", "validation_error");
  consumeNonce(body.nonce);

  const deviceId: number | null = ctx.device?.deviceId ?? (body.device_id != null ? Number(body.device_id) : null);
  let locationId: number | null = ctx.device?.locationId ?? null;
  const embedding = parseEmbedding(body.embedding);
  const livenessScore = body.liveness_score != null ? Number(body.liveness_score) : null;
  const livenessMode = body.liveness_mode ? String(body.liveness_mode) : "passive";
  const flags: string[] = [];
  let employeeId: number | null = null;
  let serverScore: number | null = null;

  const lockBy = mode === "kiosk" ? { deviceId, employeeId: null } : { deviceId: null, employeeId: ctx.user?.employeeId ?? null };
  const lock = checkFailedLock(lockBy.deviceId, lockBy.employeeId);
  if (lock.locked) {
    logScanAttempt({ deviceId, employeeId: ctx.user?.employeeId ?? null, result: "locked", failReason: "too_many_failures", eventTime: eventTime.toISOString() });
    notifyManagement(ctx.user?.employeeId ?? 0, "Percobaan scan gagal beruntun", `Terdeteksi ${lock.count} percobaan gagal. Perangkat/akun dikunci sementara.`, "warning", "#/anomalies");
    throw new HttpError(429, "Terlalu banyak percobaan gagal. Tunggu beberapa menit atau hubungi HRD.", "temporarily_locked");
  }

  const reject = (reason: string, message: string, code: string, extra?: any): never => {
    logScanAttempt({ deviceId, employeeId, locationId, result: "rejected", failReason: reason, matchScore: serverScore, livenessScore, livenessMode, eventTime: eventTime.toISOString() });
    throw new HttpError(422, message, code, extra);
  };

  if (mode === "mobile") {
    if (!ctx.user?.employeeId) throw new HttpError(403, "Akun tidak terhubung dengan data karyawan.", "no_employee");
    employeeId = ctx.user.employeeId;
    const lat = Number(body.lat), lng = Number(body.lng);
    const geo = validateGeofence(employeeId, lat, lng, body.gps_accuracy != null ? Number(body.gps_accuracy) : undefined, eventTime);
    if (!geo.ok) {
      logScanAttempt({ deviceId, employeeId, result: "rejected", failReason: "geofence", matchScore: null, livenessScore, eventTime: eventTime.toISOString() });
      throw new HttpError(422, geo.reason ?? "Di luar area kerja.", "outside_geofence", { distance_m: Math.round(geo.distance_m), location: geo.location?.name ?? null });
    }
    if (geo.location) locationId = geo.location.id;
    if (!geo.inside) flags.push("outside_geofence_flexible");
    const sp = speedAnomaly(employeeId, lat, lng, eventTime);
    if (sp.suspect) flags.push("location_jump");
    if (body.is_mock_location === true || body.integrity_failed === true) flags.push("device_integrity_suspect");
    if (!embedding) reject("missing_embedding", "Data wajah tidak terkirim. Ulangi scan.", "missing_embedding");
    const matches = matchTemplates(embedding!, { employeeId });
    serverScore = matches[0]?.score ?? 0;
    const grayLow = settingNum("gray_zone_low_cosine");
    const threshold = settingNum("match_threshold_cosine");
    if (serverScore < grayLow) {
      const emp = getEmployeeOr404(employeeId);
      if (emp.enrollment_status !== "enrolled") reject("not_enrolled", "Wajah belum terdaftar. Hubungi HRD untuk enrollment.", "not_enrolled");
      reject("face_mismatch", "Wajah tidak cocok dengan data Anda. Coba lagi dengan pencahayaan lebih baik.", "face_mismatch", { score: Number(serverScore.toFixed(4)) });
    }
    if (serverScore < threshold) {
      // Zona abu-abu: minta scan ulang (FR-ATT-05), jangan lolos diam-diam
      logScanAttempt({ deviceId, employeeId, locationId, result: "gray_zone", failReason: "gray_zone", matchScore: serverScore, livenessScore, livenessMode, eventTime: eventTime.toISOString() });
      throw new HttpError(422, `Kemiripan wajah sedang (${Math.round(serverScore * 100)}%). Ulangi scan dengan pencahayaan lebih baik dan wajah menghadap kamera.`, "gray_zone", { score: Number(serverScore.toFixed(4)) });
    }
  } else {
    if (!ctx.device) throw new HttpError(401, "Device token kiosk diperlukan.", "unauthorized");
    if (body.employee_id != null) {
      employeeId = Number(body.employee_id);
      if (embedding) {
        const matches = matchTemplates(embedding, { employeeId, locationId });
        serverScore = matches[0]?.score ?? 0;
        if (serverScore < settingNum("gray_zone_low_cosine")) {
          reject("server_reverify_failed", "Verifikasi ulang server gagal. Ulangi scan.", "face_mismatch", { score: Number(serverScore.toFixed(4)) });
        }
        if (serverScore < settingNum("match_threshold_cosine")) flags.push("gray_zone_online");
      }
    } else if (embedding) {
      const matches = matchTemplates(embedding, { locationId });
      const top = matches[0];
      if (!top || top.score < settingNum("gray_zone_low_cosine")) {
        logScanAttempt({ deviceId, result: "rejected", failReason: "unknown_face", matchScore: top?.score ?? 0, livenessScore, livenessMode, locationId, eventTime: eventTime.toISOString() });
        throw new HttpError(422, "Wajah tidak dikenali.", "face_not_recognized", { score: top?.score ?? 0 });
      }
      employeeId = top.employee_id;
      serverScore = top.score;
      if (top.score < settingNum("match_threshold_cosine")) {
        logScanAttempt({ deviceId, employeeId, result: "gray_zone", failReason: "gray_zone", matchScore: top.score, livenessScore, livenessMode, locationId, eventTime: eventTime.toISOString() });
        const masked = `${top.name.slice(0, 1)}***`;
        throw new HttpError(422, `Kemiripan sedang (${(top.score * 100).toFixed(0)}%). Lakukan verifikasi tambahan: ${setting("kiosk_gray_zone_action") === "pin" ? "masukkan PIN" : "ulangi scan dengan tantangan liveness"}.`, "gray_zone", { score: top.score, candidate: masked });
      }
    } else {
      throw new HttpError(422, "employee_id atau embedding wajib diisi pada mode kiosk.", "validation_error");
    }
  }

  const employee = getEmployeeOr404(employeeId!);
  if (employee.status !== "active") reject("inactive_employee", "Karyawan tidak aktif.", "inactive_employee");
  if (!livenessScore || livenessScore < settingNum("liveness_threshold")) {
    reject("liveness_failed", "Verifikasi keaslian gagal. Pastikan wajah terlihat jelas dan tidak menggunakan foto/video.", "liveness_failed");
  }

  const tz = employeeTimezone(employeeId!);
  const type: "in" | "out" = body.type === "in" || body.type === "out" ? body.type : determineType(employeeId!, eventTime, tz);
  try {
    assertNoDuplicate(employeeId!, type, eventTime);
  } catch (e) {
    logScanAttempt({ deviceId, employeeId, locationId, result: "rejected", failReason: "duplicate", matchScore: serverScore, livenessScore, livenessMode, eventTime: eventTime.toISOString() });
    throw e;
  }

  const st = computeStatus({ employeeId: employeeId!, type, eventTime, tz });
  const workDate = type === "in" ? localDate(eventTime, tz) : lastInWorkDate(employeeId!, eventTime, tz) ?? localDate(eventTime, tz);
  let status = st.status;
  let notes = st.note ?? null;
  if (flags.length) {
    if (status === "on_time" || status === "overtime") status = "pending_review";
    notes = `flags:${flags.join(",")}${st.note ? ` | ${st.note}` : ""}`;
  }

  const evidenceRef = saveEvidence(body.evidence, `scan-${employeeId}`);
  const logId = insert("attendance_logs", {
    employee_id: employeeId!, type, event_time: eventTime.toISOString(), server_time: new Date().toISOString(),
    work_date: workDate, device_id: deviceId, location_id: locationId,
    lat: Number.isFinite(Number(body.lat)) ? Number(body.lat) : null,
    lng: Number.isFinite(Number(body.lng)) ? Number(body.lng) : null,
    gps_accuracy: body.gps_accuracy != null ? Number(body.gps_accuracy) : null,
    match_score: serverScore, liveness_score: livenessScore, liveness_mode: livenessMode,
    status, source: ctx.device ? "online" : "mobile", idempotency_key: idem,
    late_minutes: st.late_minutes, early_leave_minutes: st.early_leave_minutes,
    overtime_minutes: st.overtime_minutes, work_minutes: st.work_minutes, notes,
  });
  logScanAttempt({ deviceId, employeeId, locationId, result: "accepted", matchScore: serverScore, livenessScore, livenessMode, eventTime: eventTime.toISOString(), evidenceRef });

  const log = get<any>(
    `SELECT al.*, e.name AS employee_name, e.nip, e.photo_ref, l.name AS location_name, d.name AS device_name
     FROM attendance_logs al JOIN employees e ON e.id = al.employee_id
     LEFT JOIN locations l ON l.id = al.location_id LEFT JOIN devices d ON d.id = al.device_id
     WHERE al.id = ?`, logId,
  );
  publish("attendance", attendanceDto(log), ["admin", "kiosk"]);
  if (status === "late") {
    notifyManagement(employeeId!, "Karyawan terlambat", `${employee.name} check-in terlambat ${st.late_minutes} menit pada ${localDate(eventTime, tz)}.`, "warning", "#/attendance");
  }
  if (flags.length) {
    notifyManagement(employeeId!, "Absensi perlu review", `${employee.name}: ${flags.join(", ")}.`, "warning", "#/anomalies");
  }
  if (type === "out" && status === "early_leave") {
    notifyEmployee(employeeId!, "Pulang lebih awal tercatat", `${employee.name}, Anda tercatat pulang ${st.early_leave_minutes} menit lebih awal pada ${localDate(eventTime, tz)}.`, "info", "#/my-history");
  }
  return ctx.json(scanResponse(log), 200);
}, { auth: "user-or-device", rate: 120 });

function lastInWorkDate(employeeId: number, at: Date, tz: string): string | null {
  const lookback = new Date(at.getTime() - 20 * 3600 * 1000).toISOString();
  const last = get<any>(
    `SELECT work_date FROM attendance_logs WHERE employee_id = ? AND type='in' AND event_time >= ? AND event_time <= ?
     ORDER BY event_time DESC LIMIT 1`,
    employeeId, lookback, at.toISOString(),
  );
  return last?.work_date ?? null;
}

/* ------------------------------- Override -------------------------------- */

attendanceRoutes.post("/api/attendance/override", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["employee_id", "type", "event_time", "reason"]);
  const employeeId = Number(body.employee_id);
  const employee = getEmployeeOr404(employeeId);
  const type = body.type === "out" ? "out" : "in";
  const eventTime = new Date(String(body.event_time));
  if (Number.isNaN(eventTime.getTime())) throw new HttpError(422, "event_time tidak valid.", "validation_error");
  const reason = String(body.reason).trim();
  if (reason.length < 10) throw new HttpError(422, "Alasan override wajib diisi minimal 10 karakter.", "validation_error");
  const tz = employeeTimezone(employeeId);
  const st = computeStatus({ employeeId, type, eventTime, tz, });
  const workDate = type === "in" ? localDate(eventTime, tz) : lastInWorkDate(employeeId, eventTime, tz) ?? localDate(eventTime, tz);
  const logId = insert("attendance_logs", {
    employee_id: employeeId, type, event_time: eventTime.toISOString(), server_time: new Date().toISOString(),
    work_date: workDate, device_id: null, location_id: null,
    match_score: null, liveness_score: null, liveness_mode: null,
    status: st.status === "on_time" ? "on_time" : st.status,
    source: "override", idempotency_key: `override-${employeeId}-${eventTime.getTime()}-${type}`,
    override_by: ctx.user!.id, override_reason: reason, notes: `Override oleh ${ctx.user!.name}: ${reason}`,
    late_minutes: st.late_minutes, early_leave_minutes: st.early_leave_minutes,
    overtime_minutes: st.overtime_minutes, work_minutes: st.work_minutes,
  });
  audit({
    actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "attendance.override",
    objectType: "employee", objectId: employeeId,
    detail: { type, event_time: eventTime.toISOString(), reason, attendance_id: logId }, ip: ctx.ip,
  });
  notifyEmployee(employeeId, "Absensi di-override HRD", `HRD mencatat absen ${type === "in" ? "masuk" : "pulang"} untuk Anda pada ${localDate(eventTime, tz)} dengan alasan: ${reason}`, "info", "#/my-history");
  publish("attendance", { employee_id: employeeId, employee_name: employee.name, type, status: st.status, source: "override" }, ["admin"]);
  return ctx.json({ ok: true, id: logId, status: st.status, message: "Override tercatat dengan jejak audit." }, 201);
}, { auth: "user" });

/* --------------------------- Riwayat & monitoring ------------------------ */

const LOG_SELECT = `
  SELECT al.*, e.name AS employee_name, e.nip, e.photo_ref, e.department_id,
         dv.name AS device_name, l.name AS location_name
  FROM attendance_logs al
  JOIN employees e ON e.id = al.employee_id
  LEFT JOIN devices dv ON dv.id = al.device_id
  LEFT JOIN locations l ON l.id = al.location_id`;

attendanceRoutes.get("/api/attendance/logs", async (ctx) => {
  const { page, limit, offset } = paginate(ctx.query, { page: 1, limit: 25, max: 200 });
  const scope = employeeScope(ctx.user!, "e");
  const conds = [scope.sql];
  const params = [...scope.params];
  const q = ctx.query;
  if (q.get("employee_id")) { conds.push("al.employee_id = ?"); params.push(Number(q.get("employee_id"))); }
  if (q.get("department_id")) { conds.push("e.department_id = ?"); params.push(Number(q.get("department_id"))); }
  if (q.get("location_id")) { conds.push("al.location_id = ?"); params.push(Number(q.get("location_id"))); }
  if (q.get("device_id")) { conds.push("al.device_id = ?"); params.push(Number(q.get("device_id"))); }
  if (q.get("type")) { conds.push("al.type = ?"); params.push(q.get("type")); }
  if (q.get("status")) { conds.push("al.status = ?"); params.push(q.get("status")); }
  if (q.get("source")) { conds.push("al.source = ?"); params.push(q.get("source")); }
  if (q.get("from")) { conds.push("al.event_time >= ?"); params.push(new Date(q.get("from")! + "T00:00:00").toISOString()); }
  if (q.get("to")) { conds.push("al.event_time <= ?"); params.push(new Date(q.get("to")! + "T23:59:59").toISOString()); }
  if (q.get("search")) { conds.push("(e.name LIKE ? OR e.nip LIKE ?)"); const s = `%${q.get("search")}%`; params.push(s, s); }
  const where = conds.join(" AND ");
  const total = get<{ n: number }>(
    `SELECT COUNT(*) n FROM attendance_logs al JOIN employees e ON e.id = al.employee_id WHERE ${where}`, ...params)?.n ?? 0;
  const rows = all<any>(
    `${LOG_SELECT} WHERE ${where} ORDER BY al.event_time DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  return ctx.json({ items: rows.map(attendanceDto), total, page, limit });
}, { auth: "user" });

attendanceRoutes.get("/api/attendance/rekap", async (ctx) => {
  const date = ctx.query.get("date") || localDate(new Date(), "Asia/Jakarta");
  const scope = employeeScope(ctx.user!, "e");
  const employees = all<{ id: number; nip: string; name: string; position: string; department_name: string }>(
    `SELECT e.id, e.nip, e.name, e.position, d.name AS department_name
     FROM employees e LEFT JOIN departments d ON d.id = e.department_id
     WHERE e.status = 'active' AND ${scope.sql}
       ${ctx.query.get("department_id") ? "AND e.department_id = " + Number(ctx.query.get("department_id")) : ""}
     ORDER BY e.name`, ...scope.params);
  const loc = ctx.query.get("location_id") ? Number(ctx.query.get("location_id")) : null;
  const filtered = loc ? employees.filter((e) => {
    const row = get<{ n: number }>(
      `SELECT COUNT(*) n FROM employee_locations WHERE employee_id = ?`, e.id);
    if (!row?.n) return true;
    return !!get("SELECT 1 x FROM employee_locations WHERE employee_id = ? AND location_id = ?", e.id, loc);
  }) : employees;
  const rows = dailyRecap(filtered, date);
  return ctx.json({ date, items: rows });
}, { auth: "user" });

attendanceRoutes.get("/api/attendance/history", async (ctx) => {
  const employeeId = Number(ctx.query.get("employee_id") || ctx.user!.employeeId || 0);
  if (!employeeId) throw new HttpError(422, "employee_id diperlukan.", "validation_error");
  if (!canViewEmployee(ctx.user!, employeeId)) throw new HttpError(403, "Akses ditolak", "forbidden");
  const from = ctx.query.get("from") || localDate(new Date(Date.now() - 30 * 86400000), "Asia/Jakarta");
  const to = ctx.query.get("to") || localDate(new Date(), "Asia/Jakarta");
  const rows = all<any>(
    `${LOG_SELECT} WHERE al.employee_id = ? AND al.event_time >= ? AND al.event_time <= ?
     ORDER BY al.event_time DESC`,
    employeeId, new Date(from + "T00:00:00").toISOString(), new Date(to + "T23:59:59").toISOString(),
  );
  const ref = employeeRef(employeeId);
  const summary = ref ? {
    monthly: (() => {
      const m = to.slice(0, 7);
      const ms = monthlySummary(ref, m);
      return { month: m, present_days: ms.present_days, late_days: ms.late_days, absent_days: ms.absent_days, overtime_minutes: ms.overtime_minutes, work_minutes: ms.work_minutes, avg_in_time: ms.avg_in_time };
    })(),
    leave: leaveBalance(employeeId),
  } : null;
  return ctx.json({ items: rows.map(attendanceDto), summary });
}, { auth: "user" });

attendanceRoutes.get("/api/attendance/last-status", async (ctx) => {
  const employeeId = ctx.user!.employeeId;
  if (!employeeId) throw new HttpError(403, "Akun tidak terhubung ke karyawan.", "no_employee");
  const last = get<any>(
    `${LOG_SELECT} WHERE al.employee_id = ? ORDER BY al.event_time DESC LIMIT 1`, employeeId);
  const tz = employeeTimezone(employeeId);
  const suggested = last ? (last.type === "in" ? "out" : "in") : "in";
  const todayRow = dailyRecap([employeeRef(employeeId)!], localDate(new Date(), tz))[0];
  return ctx.json({
    last: last ? attendanceDto(last) : null,
    suggested_type: suggested,
    today: todayRow,
    leave: leaveBalance(employeeId),
    liveness: { mode: setting("liveness_mode"), threshold: settingNum("liveness_threshold") },
  });
}, { auth: "user" });

/* ------------------------------ Scan attempts ---------------------------- */

attendanceRoutes.post("/api/attendance/scan-attempts", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["result"]);
  const employeeId = ctx.user?.employeeId ?? (body.employee_id != null && ctx.device ? Number(body.employee_id) : null);
  logScanAttempt({
    deviceId: ctx.device?.deviceId ?? null,
    employeeId,
    locationId: ctx.device?.locationId ?? null,
    result: ["rejected", "no_face", "gray_zone"].includes(body.result) ? body.result : "rejected",
    failReason: body.fail_reason ?? null,
    matchScore: body.match_score ?? null,
    livenessScore: body.liveness_score ?? null,
    livenessMode: body.liveness_mode ?? null,
    eventTime: body.event_time ?? new Date().toISOString(),
    evidenceRef: saveEvidence(body.evidence, "local"),
  });
  return ctx.json({ ok: true }, 201);
}, { auth: "user-or-device", rate: 120 });

attendanceRoutes.get("/api/attendance/scan-attempts", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin", "manager"]);
  const { page, limit, offset } = paginate(ctx.query, { page: 1, limit: 25, max: 200 });
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  const q = ctx.query;
  if (ctx.user!.role === "manager" && ctx.user!.employeeId) {
    conds.push(`sa.employee_id IN (SELECT id FROM employees WHERE department_id IN
      (SELECT department_id FROM employees WHERE id = ?))`);
    params.push(ctx.user!.employeeId);
  }
  if (q.get("result")) { conds.push("sa.result = ?"); params.push(q.get("result")); }
  if (q.get("device_id")) { conds.push("sa.device_id = ?"); params.push(Number(q.get("device_id"))); }
  if (q.get("employee_id")) { conds.push("sa.employee_id = ?"); params.push(Number(q.get("employee_id"))); }
  if (q.get("from")) { conds.push("sa.event_time >= ?"); params.push(new Date(q.get("from")! + "T00:00:00").toISOString()); }
  if (q.get("to")) { conds.push("sa.event_time <= ?"); params.push(new Date(q.get("to")! + "T23:59:59").toISOString()); }
  const where = conds.join(" AND ");
  const total = get<{ n: number }>(`SELECT COUNT(*) n FROM scan_attempts sa WHERE ${where}`, ...params)?.n ?? 0;
  const rows = all<any>(
    `SELECT sa.*, e.name AS employee_name, d.name AS device_name, l.name AS location_name
     FROM scan_attempts sa
     LEFT JOIN employees e ON e.id = sa.employee_id
     LEFT JOIN devices d ON d.id = sa.device_id
     LEFT JOIN locations l ON l.id = sa.location_id
     WHERE ${where} ORDER BY sa.event_time DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  return ctx.json({ items: rows, total, page, limit });
}, { auth: "user" });
