/** Manajemen izin/cuti/koreksi absen & alur persetujuan multi-level (FR-LVE, FR-ATT-12). */
import { Router, HttpError, paginate, requireFields } from "../lib/http.ts";
import { all, get, insert, run, settingNum, tx, update } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { canViewEmployee, employeeScope, requireRole } from "../lib/rbac.ts";
import { daysBetween } from "../lib/time.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { UPLOAD_DIR } from "../config.ts";
import { notifyEmployee, notifyManagement, notifyUser } from "./helpers.ts";
import { issuePermitForLeave } from "../lib/permits.ts";
import { guardSelfAction, canActForEmployee } from "../lib/sod.ts";
import { fileUrl } from "../lib/files.ts";
import { isPayrollLocked } from "../lib/payroll.ts";
export const leaveRoutes = new Router();

const LEAVE_TYPES: Record<string, string> = { izin: "Izin", tidak_berangkat: "Tidak Berangkat", cuti: "Cuti", sakit: "Sakit", koreksi: "Koreksi Absen" };

function leaveDto(r: any) {
  const half = Number(r.half_day) === 1;
  const span = daysBetween(r.start_date, r.end_date);
  return {
    ...r,
    type_label: r.leave_type_name ?? LEAVE_TYPES[r.type] ?? r.type,
    days: r.type === "koreksi" ? 0 : half ? 0.5 : span,
    duration_label: r.type === "koreksi"
      ? "Koreksi"
      : half
        ? `Setengah hari (${r.half_day_period === "pm" ? "siang" : "pagi"})`
        : `${span} hari`,
  };
}

/** Master jenis cuti (tahunan + normatif) dengan jatah hari. */
leaveRoutes.get("/api/leaves/types", async (ctx) => {
  const rows = all<any>(
    "SELECT code, name, days, category, requires_document FROM leave_types WHERE is_active = 1 ORDER BY sort_order, name");
  return ctx.json({ items: rows });
}, { auth: "user" });

function saveAttachment(base64: string | undefined): string | null {
  if (!base64 || typeof base64 !== "string") return null;
  const m = base64.match(/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,(.+)$/);
  if (!m) return null;
  const buf = Buffer.from(m[3], "base64");
  if (buf.length > 3 * 1024 * 1024) return null;
  const ext = m[1].includes("pdf") ? "pdf" : m[1].includes("webp") ? "webp" : m[1].includes("png") ? "png" : "jpg";
  const name = `leave/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  writeFileSync(join(UPLOAD_DIR, name), buf);
  return name;
}

leaveRoutes.post("/api/leaves", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["type", "start_date", "end_date", "reason"]);
  const type = String(body.type);
  if (!LEAVE_TYPES[type]) throw new HttpError(422, "Jenis pengajuan tidak valid.", "validation_error");
  const employeeId = body.employee_id ? Number(body.employee_id) : ctx.user!.employeeId;
  if (!employeeId) throw new HttpError(403, "Akun tidak terhubung ke karyawan.", "no_employee");
  if (ctx.user!.role === "employee" && ctx.user!.employeeId !== employeeId) throw new HttpError(403, "Akses ditolak", "forbidden");
  // Hanya HRD/Super Admin yang boleh mengajukan atas nama karyawan lain (mis. koreksi absen).
  if (!canActForEmployee(ctx.user!, employeeId)) {
    throw new HttpError(403, "Anda hanya dapat mengajukan untuk diri sendiri.", "forbidden");
  }
  if (String(body.reason).trim().length < 5) throw new HttpError(422, "Alasan minimal 5 karakter.", "validation_error");
  if (body.start_date > body.end_date) throw new HttpError(422, "Tanggal selesai harus setelah tanggal mulai.", "validation_error");

  const halfDay = type !== "koreksi" && body.half_day === true ? 1 : 0;
  const halfDayPeriod = halfDay ? (body.half_day_period === "pm" ? "pm" : "am") : null;
  if (halfDay && body.start_date !== body.end_date) {
    throw new HttpError(422, "Izin setengah hari hanya untuk satu tanggal.", "validation_error");
  }
  const requestedDays = halfDay ? 0.5 : daysBetween(body.start_date, body.end_date);
  const daySum = (rows: any[]) => rows.reduce((a, r) => a + (Number(r.half_day) === 1 ? 0.5 : daysBetween(r.start_date, r.end_date)), 0);

  let leaveTypeCode: string | null = null;
  let leaveTypeName: string | null = null;
  if (type === "cuti") {
    const code = body.leave_type_code ? String(body.leave_type_code) : "CUTI_TAHUNAN";
    const lt = get<any>("SELECT * FROM leave_types WHERE code = ? AND is_active = 1", code);
    if (!lt) throw new HttpError(422, "Jenis cuti tidak valid.", "validation_error");
    leaveTypeCode = lt.code;
    leaveTypeName = lt.name;
    if (lt.category === "annual") {
      const quota = settingNum("leave_annual_quota");
      const year = String(body.start_date).slice(0, 4);
      const annualOnly = "(leave_type_code IS NULL OR leave_type_code = 'CUTI_TAHUNAN')";
      const used = daySum(all<any>(
        `SELECT start_date, end_date, half_day FROM leave_requests WHERE employee_id=? AND type='cuti' AND status='approved'
           AND ${annualOnly} AND start_date >= ? AND start_date <= ?`,
        employeeId, `${year}-01-01`, `${year}-12-31`,
      ));
      const pending = daySum(all<any>(
        `SELECT start_date, end_date, half_day FROM leave_requests WHERE employee_id=? AND type='cuti'
           AND status IN ('pending_l1','pending_security','pending_hrd') AND ${annualOnly} AND start_date >= ?`,
        employeeId, `${year}-01-01`,
      ));
      if (used + pending + requestedDays > quota) {
        throw new HttpError(422, `Saldo cuti tidak mencukupi. Kuota ${quota} hari, terpakai ${used}, menunggu ${pending}, diminta ${requestedDays}.`, "insufficient_leave_balance");
      }
    } else {
      if (requestedDays > Number(lt.days)) {
        throw new HttpError(422, `${lt.name} maksimal ${lt.days} hari (diajukan ${requestedDays} hari).`, "leave_type_limit");
      }
      if (lt.requires_document && !(typeof body.attachment === "string" && /^data:(image\/(jpeg|png|webp)|application\/pdf);base64,/.test(body.attachment))) {
        throw new HttpError(422, `${lt.name} memerlukan dokumen pendukung (lampiran JPG/PNG/WebP/PDF).`, "attachment_required");
      }
    }
  }
  if (type === "koreksi" && !body.correction_type) {
    throw new HttpError(422, "Koreksi absen memerlukan correction_type (in/out).", "validation_error");
  }

  const employee = get<any>("SELECT id, name, manager_id FROM employees WHERE id = ?", employeeId);
  const hasManager = !!employee?.manager_id;
  const needsSecurity = type !== "koreksi";
  const status = hasManager ? "pending_l1" : needsSecurity ? "pending_security" : "pending_hrd";
  const currentLevel = hasManager ? 1 : 2;
  const attachmentRef = saveAttachment(body.attachment);
  const typeLabel = leaveTypeName ?? LEAVE_TYPES[type]!;
  const id = insert("leave_requests", {
    employee_id: employeeId, type, leave_type_code: leaveTypeCode,
    half_day: halfDay, half_day_period: halfDayPeriod,
    start_date: body.start_date, end_date: body.end_date,
    reason: String(body.reason).trim().slice(0, 1000),
    correction_type: body.correction_type ?? null, correction_time: body.correction_time ?? null,
    attachment_ref: attachmentRef, status, current_level: currentLevel,
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "leave.submitted", objectType: "leave_request", objectId: id, detail: { type, leave_type_code: leaveTypeCode, half_day: halfDay, start_date: body.start_date, end_date: body.end_date }, ip: ctx.ip });

  notifyManagement(employeeId, `Pengajuan ${typeLabel} baru`,
    `${employee.name} mengajukan ${typeLabel} ${body.start_date} s/d ${body.end_date}. Menunggu persetujuan.`, "info", "#/leaves");
  // HRD tidak boleh menyetujui pengajuannya sendiri → beri tahu Super Admin sebagai pemutus akhir.
  const requesterRole = get<{ role: string }>("SELECT role FROM users WHERE employee_id = ? AND is_active = 1", employeeId)?.role;
  if (requesterRole === "hrd") {
    for (const u of all<{ id: number }>("SELECT id FROM users WHERE role = 'superadmin' AND is_active = 1")) {
      notifyUser(u.id, `Pengajuan ${typeLabel} dari HRD`,
        `${employee.name} (HRD) mengajukan ${typeLabel} ${body.start_date} s/d ${body.end_date}. Persetujuan akhir ada di Super Admin.`,
        "warning", "#/leaves");
    }
  }
  if (needsSecurity && !hasManager) {
    for (const u of all<{ id: number }>("SELECT id FROM users WHERE role='security' AND is_active=1")) {
      run("INSERT INTO notifications(user_id,title,body,type,link) VALUES(?,?,?,?,?)", u.id, "Persetujuan Security diperlukan",
        `${employee.name}: ${typeLabel} ${body.start_date} s/d ${body.end_date}`, "warning", "#/gate");
    }
  }
  const approver = hasManager ? get<{ id: number; name: string }>("SELECT u.id, e.name FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.employee_id = ?", employee.manager_id) : null;
  return ctx.json({ id, status, approver: approver?.name ?? (needsSecurity ? "Security" : "HRD"), message: "Pengajuan dikirim dan menunggu persetujuan." }, 201);
}, { auth: "user", rate: 30 });

leaveRoutes.get("/api/leaves", async (ctx) => {
  const { page, limit, offset } = paginate(ctx.query, { page: 1, limit: 25, max: 200 });
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  const q = ctx.query;
  function securityQueueWanted(statusParam: string | null): boolean {
    if (!statusParam) return true;
    const statuses = statusParam.split(",").map((s) => s.trim()).filter(Boolean);
    return statuses.length === 0 || statuses.includes("pending_security");
  }
  if (q.get("mine") === "1" || ctx.user!.role === "employee") {
    conds.push("lr.employee_id = ?"); params.push(ctx.user!.employeeId ?? -1);
  } else if (ctx.user!.role === "security") {
    // Security melihat antrean persetujuan tahap Security + pengajuannya sendiri.
    if (securityQueueWanted(q.get("status"))) {
      conds.push("(lr.status = 'pending_security' OR lr.employee_id = ?)");
      params.push(ctx.user!.employeeId ?? -1);
    } else {
      conds.push("lr.employee_id = ?"); params.push(ctx.user!.employeeId ?? -1);
    }
  } else {
    const scope = employeeScope(ctx.user!, "e");
    conds.push(scope.sql); params.push(...scope.params);
  }
  if (q.get("status")) {
    const statuses = q.get("status")!.split(",");
    conds.push(`lr.status IN (${statuses.map(() => "?").join(",")})`);
    params.push(...statuses);
  }
  if (q.get("type")) { conds.push("lr.type = ?"); params.push(q.get("type")); }
  if (q.get("employee_id")) { conds.push("lr.employee_id = ?"); params.push(Number(q.get("employee_id"))); }
  const where = conds.join(" AND ");
  const total = get<{ n: number }>(
    `SELECT COUNT(*) n FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id WHERE ${where}`, ...params)?.n ?? 0;
  const rows = all<any>(
    `SELECT lr.*, e.name AS employee_name, e.nip, e.photo_ref, d.name AS department_name, lt.name AS leave_type_name,
            (SELECT p.code FROM permits p WHERE p.request_type = lr.type AND p.request_id = lr.id AND p.status = 'active' ORDER BY p.id DESC LIMIT 1) AS permit_code,
            (SELECT p.qr_token FROM permits p WHERE p.request_type = lr.type AND p.request_id = lr.id AND p.status = 'active' ORDER BY p.id DESC LIMIT 1) AS permit_token
     FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id
     LEFT JOIN departments d ON d.id = e.department_id
     LEFT JOIN leave_types lt ON lt.code = lr.leave_type_code
     WHERE ${where} ORDER BY lr.created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  const items = rows.map((r) => ({ ...leaveDto(r), attachment_url: fileUrl(r.attachment_ref) }));
  return ctx.json({ items, total, page, limit });
}, { auth: "user" });

leaveRoutes.get("/api/leaves/balance/:employeeId", async (ctx) => {
  const employeeId = Number(ctx.params.employeeId);
  if (!canViewEmployee(ctx.user!, employeeId)) throw new HttpError(403, "Akses ditolak", "forbidden");
  const year = Number(ctx.query.get("year") || new Date().getFullYear());
  const quota = settingNum("leave_annual_quota");
  const rows = all<any>(
    `SELECT start_date, end_date, half_day FROM leave_requests WHERE employee_id=? AND type='cuti' AND status='approved'
       AND (leave_type_code IS NULL OR leave_type_code='CUTI_TAHUNAN')
       AND start_date >= ? AND start_date <= ?`,
    employeeId, `${year}-01-01`, `${year}-12-31`);
  const used = rows.reduce((a, r) => a + (Number(r.half_day) === 1 ? 0.5 : daysBetween(r.start_date, r.end_date)), 0);
  return ctx.json({ year, quota, used, remaining: Math.max(0, quota - used) });
}, { auth: "user" });

leaveRoutes.get("/api/leaves/:id", async (ctx) => {
  const id = Number(ctx.params.id);
  const r = get<any>(
    `SELECT lr.*, e.name AS employee_name, e.nip, lt.name AS leave_type_name,
            (SELECT p.code FROM permits p WHERE p.request_type = lr.type AND p.request_id = lr.id AND p.status = 'active' ORDER BY p.id DESC LIMIT 1) AS permit_code,
            (SELECT p.qr_token FROM permits p WHERE p.request_type = lr.type AND p.request_id = lr.id AND p.status = 'active' ORDER BY p.id DESC LIMIT 1) AS permit_token
     FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id
     LEFT JOIN leave_types lt ON lt.code = lr.leave_type_code
     WHERE lr.id = ?`, id);
  if (!r) throw new HttpError(404, "Pengajuan tidak ditemukan", "not_found");
  const securityQueueItem = ctx.user!.role === "security" && r.status === "pending_security";
  if (!canViewEmployee(ctx.user!, r.employee_id) && !securityQueueItem) throw new HttpError(403, "Akses ditolak", "forbidden");
  const approvals = all<any>(
    `SELECT la.*, u.email AS approver_email, e.name AS approver_name FROM leave_approvals la
     LEFT JOIN users u ON u.id = la.approver_id LEFT JOIN employees e ON e.id = u.employee_id
     WHERE la.leave_id = ? ORDER BY la.acted_at`, id);
  return ctx.json({ item: { ...leaveDto(r), attachment_url: fileUrl(r.attachment_ref) }, approvals });
}, { auth: "user" });

leaveRoutes.post("/api/leaves/:id/decide", async (ctx) => {
  const id = Number(ctx.params.id);
  const body = await ctx.body();
  requireFields(body, ["action"]);
  const action = body.action === "approve" ? "approved" : body.action === "reject" ? "rejected" : null;
  if (!action) throw new HttpError(422, "Aksi harus approve atau reject.", "validation_error");
  const leave = get<any>(
    `SELECT lr.*, e.name AS employee_name, e.manager_id, lt.name AS leave_type_name
     FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id
     LEFT JOIN leave_types lt ON lt.code = lr.leave_type_code
     WHERE lr.id = ?`, id);
  if (!leave) throw new HttpError(404, "Pengajuan tidak ditemukan", "not_found");
  if (action === "approved" && isPayrollLocked(leave.start_date)) {
    throw new HttpError(409, `Periode ${String(leave.start_date).slice(0, 7)} sudah dikunci payroll. Buka kunci terlebih dahulu.`, "payroll_locked");
  }
  // Anti-kecurangan: tidak ada yang boleh menyetujui pengajuannya sendiri (kecuali Super Admin).
  guardSelfAction(ctx.user!, leave.employee_id, "menyetujui pengajuan", ctx.ip);
  if (!["pending_l1", "pending_security", "pending_hrd"].includes(leave.status)) throw new HttpError(409, "Pengajuan sudah diproses.", "already_decided");

  const isHrd = ["hrd", "superadmin"].includes(ctx.user!.role);
  const isLineManager = ctx.user!.employeeId != null && ctx.user!.employeeId === leave.manager_id;
  const isSecurity = ctx.user!.role === "security";
  const needsSecurity = leave.type !== "koreksi";
  const level = Number(leave.current_level);
  if (level === 1 && !isLineManager && !isHrd) throw new HttpError(403, "Anda bukan approver tingkat 1 untuk pengajuan ini.", "forbidden");
  if (level === 2 && needsSecurity && !isSecurity && !isHrd) throw new HttpError(403, "Pengajuan ini menunggu persetujuan Security.", "forbidden");
  if (level === 2 && !needsSecurity && !isHrd) throw new HttpError(403, "Persetujuan final hanya oleh HRD.", "forbidden");
  if (level === 3 && !isHrd) throw new HttpError(403, "Persetujuan final hanya oleh HRD.", "forbidden");

  const comment = body.comment ? String(body.comment).slice(0, 500) : null;
  const result = tx(() => {
    if (action === "rejected") {
      insert("leave_approvals", { leave_id: id, level, approver_id: ctx.user!.id, action: "rejected", comment });
      update("leave_requests", id, { status: "rejected", decided_at: new Date().toISOString() });
      return { status: "rejected", forwarded: null as null | "security" | "hrd" };
    }
    if (needsSecurity && level === 1) {
      insert("leave_approvals", { leave_id: id, level: 1, approver_id: ctx.user!.id, action: "forwarded", comment });
      update("leave_requests", id, { status: "pending_security", current_level: 2 });
      return { status: "pending_security", forwarded: "security" as const };
    }
    if (needsSecurity && level === 2) {
      insert("leave_approvals", { leave_id: id, level: 2, approver_id: ctx.user!.id, action: "forwarded", comment });
      update("leave_requests", id, { status: "pending_hrd", current_level: 3 });
      return { status: "pending_hrd", forwarded: "hrd" as const };
    }
    if (leave.type === "koreksi") {
      if (leave.target_attendance_id) {
        run("UPDATE attendance_logs SET event_time = ?, notes = COALESCE(notes, '') || ' [Dikoreksi]' WHERE id = ?",
          leave.corrected_time, leave.target_attendance_id);
      } else if (leave.corrected_type && leave.corrected_time) {
        insert("attendance_logs", {
          employee_id: leave.employee_id, type: leave.corrected_type, event_time: leave.corrected_time,
          server_time: new Date().toISOString(), work_date: leave.start_date, status: "on_time", source: "override",
          notes: "Koreksi absensi disetujui", idempotency_key: crypto.randomUUID(),
        });
      }
    }
    insert("leave_approvals", { leave_id: id, level, approver_id: ctx.user!.id, action: "approved", comment });
    update("leave_requests", id, { status: "approved", decided_at: new Date().toISOString() });
    if (leave.type !== "koreksi") {
      try { issuePermitForLeave({ ...leave, status: "approved" }, ctx.user!.id); }
      catch (e) { console.error("[permit] gagal menerbitkan surat:", e); }
    }
    return { status: "approved", forwarded: null as null | "security" | "hrd" };
  });

  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: `leave.${action}`, objectType: "leave_request", objectId: id, detail: { level, comment, result: result.status }, ip: ctx.ip });
  const leaveLabel = leave.leave_type_name ?? LEAVE_TYPES[leave.type] ?? leave.type;
  const forwardedText = result.forwarded === "security" ? "disetujui atasan dan menunggu Security"
    : result.forwarded === "hrd" ? "disetujui Security dan menunggu HRD"
      : action === "approved" ? "telah disetujui final" : `ditolak${comment ? `: ${comment}` : ""}`;
  notifyEmployee(leave.employee_id,
    result.forwarded ? `Pengajuan diteruskan ke ${result.forwarded === "security" ? "Security" : "HRD"}` : `Pengajuan ${action === "approved" ? "disetujui" : "ditolak"}`,
    `Pengajuan ${leaveLabel} ${leave.start_date} s/d ${leave.end_date} ${forwardedText}.`,
    action === "approved" ? "success" : "info", "#/my-leave");
  if (result.forwarded === "security") {
    for (const u of all<{ id: number }>("SELECT id FROM users WHERE role='security' AND is_active=1")) {
      run("INSERT INTO notifications(user_id,title,body,type,link) VALUES(?,?,?,?,?)", u.id, "Persetujuan Security diperlukan",
        `${leave.employee_name}: ${leaveLabel} ${leave.start_date} s/d ${leave.end_date}`, "warning", "#/gate");
    }
  }
  if (result.forwarded === "hrd") {
    for (const u of all<{ id: number }>("SELECT id FROM users WHERE role='hrd' AND is_active=1")) {
      run("INSERT INTO notifications(user_id,title,body,type,link) VALUES(?,?,?,?,?)", u.id, "Persetujuan final diperlukan",
        `${leave.employee_name}: ${leaveLabel} ${leave.start_date} s/d ${leave.end_date}`, "info", "#/leaves");
    }
  }
  return ctx.json({ ok: true, ...result });
}, { auth: "user", rate: 60 });

leaveRoutes.post("/api/leaves/:id/cancel", async (ctx) => {
  const id = Number(ctx.params.id);
  const leave = get<any>("SELECT * FROM leave_requests WHERE id = ?", id);
  if (!leave) throw new HttpError(404, "Pengajuan tidak ditemukan", "not_found");
  if (leave.employee_id !== ctx.user!.employeeId && !["hrd", "superadmin"].includes(ctx.user!.role)) throw new HttpError(403, "Akses ditolak", "forbidden");
  if (["approved", "rejected", "cancelled"].includes(leave.status)) throw new HttpError(409, "Pengajuan tidak dapat dibatalkan.", "invalid_state");
  insert("leave_approvals", { leave_id: id, level: leave.current_level, approver_id: ctx.user!.id, action: "cancelled", comment: "Dibatalkan oleh pengaju" });
  update("leave_requests", id, { status: "cancelled", decided_at: new Date().toISOString() });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "leave.cancelled", objectType: "leave_request", objectId: id, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });
