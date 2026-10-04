/** Manajemen izin/cuti/koreksi absen & alur persetujuan multi-level (FR-LVE, FR-ATT-12). */
import { Router, HttpError, paginate, requireFields } from "../lib/http.ts";
import { all, get, insert, run, settingNum, tx, update } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { canViewEmployee, employeeScope, requireRole } from "../lib/rbac.ts";
import { daysBetween } from "../lib/time.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { UPLOAD_DIR } from "../config.ts";
import { notifyEmployee, notifyManagement } from "./helpers.ts";

export const leaveRoutes = new Router();

const LEAVE_TYPES: Record<string, string> = { izin: "Izin", cuti: "Cuti", sakit: "Sakit", koreksi: "Koreksi Absen" };

function leaveDto(r: any) {
  return {
    ...r,
    type_label: LEAVE_TYPES[r.type] ?? r.type,
    days: daysBetween(r.start_date, r.end_date),
    duration_label: r.type === "koreksi" ? "Koreksi" : `${daysBetween(r.start_date, r.end_date)} hari`,
  };
}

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
  if (String(body.reason).trim().length < 5) throw new HttpError(422, "Alasan minimal 5 karakter.", "validation_error");
  if (body.start_date > body.end_date) throw new HttpError(422, "Tanggal selesai harus setelah tanggal mulai.", "validation_error");

  if (type === "cuti") {
    const quota = settingNum("leave_annual_quota");
    const year = String(body.start_date).slice(0, 4);
    const used = all<{ start_date: string; end_date: string }>(
      `SELECT start_date, end_date FROM leave_requests WHERE employee_id=? AND type='cuti' AND status='approved' AND start_date >= ? AND start_date <= ?`,
      employeeId, `${year}-01-01`, `${year}-12-31`,
    ).reduce((a, r) => a + daysBetween(r.start_date, r.end_date), 0);
    const pending = all<{ start_date: string; end_date: string }>(
      `SELECT start_date, end_date FROM leave_requests WHERE employee_id=? AND type='cuti' AND status IN ('pending_l1','pending_hrd') AND start_date >= ?`,
      employeeId, `${year}-01-01`,
    ).reduce((a, r) => a + daysBetween(r.start_date, r.end_date), 0);
    const requested = daysBetween(body.start_date, body.end_date);
    if (used + pending + requested > quota) {
      throw new HttpError(422, `Saldo cuti tidak mencukupi. Kuota ${quota} hari, terpakai ${used}, menunggu ${pending}, diminta ${requested}.`, "insufficient_leave_balance");
    }
  }
  if (type === "koreksi" && !body.correction_type) {
    throw new HttpError(422, "Koreksi absen memerlukan correction_type (in/out).", "validation_error");
  }

  const employee = get<any>("SELECT id, name, manager_id FROM employees WHERE id = ?", employeeId);
  const hasManager = !!employee?.manager_id;
  const status = hasManager ? "pending_l1" : "pending_hrd";
  const currentLevel = hasManager ? 1 : 2;
  const attachmentRef = saveAttachment(body.attachment);
  const id = insert("leave_requests", {
    employee_id: employeeId, type, start_date: body.start_date, end_date: body.end_date,
    reason: String(body.reason).trim().slice(0, 1000),
    correction_type: body.correction_type ?? null, correction_time: body.correction_time ?? null,
    attachment_ref: attachmentRef, status, current_level: currentLevel,
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "leave.submitted", objectType: "leave_request", objectId: id, detail: { type, start_date: body.start_date, end_date: body.end_date }, ip: ctx.ip });

  notifyManagement(employeeId, `Pengajuan ${LEAVE_TYPES[type]} baru`,
    `${employee.name} mengajukan ${LEAVE_TYPES[type]} ${body.start_date} s/d ${body.end_date}. Menunggu persetujuan.`, "info", "#/leaves");
  const approver = hasManager ? get<{ id: number; name: string }>("SELECT u.id, e.name FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.employee_id = ?", employee.manager_id) : null;
  return ctx.json({ id, status, approver: approver?.name ?? "HRD", message: "Pengajuan dikirim dan menunggu persetujuan." }, 201);
}, { auth: "user", rate: 30 });

leaveRoutes.get("/api/leaves", async (ctx) => {
  const { page, limit, offset } = paginate(ctx.query, { page: 1, limit: 25, max: 200 });
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  const q = ctx.query;
  if (q.get("mine") === "1" || ctx.user!.role === "employee") {
    conds.push("lr.employee_id = ?"); params.push(ctx.user!.employeeId ?? -1);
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
    `SELECT lr.*, e.name AS employee_name, e.nip, e.photo_ref, d.name AS department_name
     FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id
     LEFT JOIN departments d ON d.id = e.department_id
     WHERE ${where} ORDER BY lr.created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  const items = rows.map((r) => ({ ...leaveDto(r), attachment_url: r.attachment_ref ? `/uploads/${r.attachment_ref}` : null }));
  return ctx.json({ items, total, page, limit });
}, { auth: "user" });

leaveRoutes.get("/api/leaves/balance/:employeeId", async (ctx) => {
  const employeeId = Number(ctx.params.employeeId);
  if (!canViewEmployee(ctx.user!, employeeId)) throw new HttpError(403, "Akses ditolak", "forbidden");
  const year = Number(ctx.query.get("year") || new Date().getFullYear());
  const quota = settingNum("leave_annual_quota");
  const rows = all<any>(
    `SELECT start_date, end_date FROM leave_requests WHERE employee_id=? AND type='cuti' AND status='approved' AND start_date >= ? AND start_date <= ?`,
    employeeId, `${year}-01-01`, `${year}-12-31`);
  const used = rows.reduce((a, r) => a + daysBetween(r.start_date, r.end_date), 0);
  return ctx.json({ year, quota, used, remaining: Math.max(0, quota - used) });
}, { auth: "user" });

leaveRoutes.get("/api/leaves/:id", async (ctx) => {
  const id = Number(ctx.params.id);
  const r = get<any>(
    `SELECT lr.*, e.name AS employee_name, e.nip FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id WHERE lr.id = ?`, id);
  if (!r) throw new HttpError(404, "Pengajuan tidak ditemukan", "not_found");
  if (!canViewEmployee(ctx.user!, r.employee_id)) throw new HttpError(403, "Akses ditolak", "forbidden");
  const approvals = all<any>(
    `SELECT la.*, u.email AS approver_email, e.name AS approver_name FROM leave_approvals la
     LEFT JOIN users u ON u.id = la.approver_id LEFT JOIN employees e ON e.id = u.employee_id
     WHERE la.leave_id = ? ORDER BY la.acted_at`, id);
  return ctx.json({ item: { ...leaveDto(r), attachment_url: r.attachment_ref ? `/uploads/${r.attachment_ref}` : null }, approvals });
}, { auth: "user" });

leaveRoutes.post("/api/leaves/:id/decide", async (ctx) => {
  const id = Number(ctx.params.id);
  const body = await ctx.body();
  requireFields(body, ["action"]);
  const action = body.action === "approve" ? "approved" : body.action === "reject" ? "rejected" : null;
  if (!action) throw new HttpError(422, "Aksi harus approve atau reject.", "validation_error");
  const leave = get<any>(
    `SELECT lr.*, e.name AS employee_name, e.manager_id FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id WHERE lr.id = ?`, id);
  if (!leave) throw new HttpError(404, "Pengajuan tidak ditemukan", "not_found");
  if (!["pending_l1", "pending_hrd"].includes(leave.status)) throw new HttpError(409, "Pengajuan sudah diproses.", "already_decided");

  const isHrd = ["hrd", "superadmin"].includes(ctx.user!.role);
  const isLineManager = ctx.user!.employeeId != null && ctx.user!.employeeId === leave.manager_id;
  if (leave.current_level === 1 && !isLineManager && !isHrd) throw new HttpError(403, "Anda bukan approver tingkat 1 untuk pengajuan ini.", "forbidden");
  if (leave.current_level === 2 && !isHrd) throw new HttpError(403, "Persetujuan final hanya oleh HRD.", "forbidden");

  const comment = body.comment ? String(body.comment).slice(0, 500) : null;
  const result = tx(() => {
    if (action === "rejected") {
      insert("leave_approvals", { leave_id: id, level: leave.current_level, approver_id: ctx.user!.id, action: "rejected", comment });
      update("leave_requests", id, { status: "rejected", decided_at: new Date().toISOString() });
      return { status: "rejected", forwarded: false };
    }
    if (leave.current_level === 1 && leave.type !== "koreksi") {
      insert("leave_approvals", { leave_id: id, level: 1, approver_id: ctx.user!.id, action: "forwarded", comment });
      update("leave_requests", id, { status: "pending_hrd", current_level: 2 });
      return { status: "pending_hrd", forwarded: true };
    }
    insert("leave_approvals", { leave_id: id, level: leave.current_level, approver_id: ctx.user!.id, action: "approved", comment });
    update("leave_requests", id, { status: "approved", decided_at: new Date().toISOString() });
    return { status: "approved", forwarded: false };
  });

  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: `leave.${action}`, objectType: "leave_request", objectId: id, detail: { level: leave.current_level, comment, result: result.status }, ip: ctx.ip });
  notifyEmployee(leave.employee_id, result.forwarded ? "Pengajuan diteruskan ke HRD" : `Pengajuan ${action === "approved" ? "disetujui" : "ditolak"}`,
    `Pengajuan ${LEAVE_TYPES[leave.type]} ${leave.start_date} s/d ${leave.end_date} ${result.forwarded ? "disetujui atasan dan diteruskan ke HRD" : action === "approved" ? "telah disetujui final" : `ditolak${comment ? `: ${comment}` : ""}`}.`, action === "approved" ? "success" : "info", "#/my-leave");
  if (result.forwarded) {
    for (const u of all<{ id: number }>("SELECT id FROM users WHERE role='hrd' AND is_active=1")) {
      run("INSERT INTO notifications(user_id,title,body,type,link) VALUES(?,?,?,?,?)", u.id, "Persetujuan final diperlukan", `${leave.employee_name}: ${LEAVE_TYPES[leave.type]} ${leave.start_date} s/d ${leave.end_date}`, "info", "#/leaves");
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
