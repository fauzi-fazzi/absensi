/** Manajemen karyawan & departemen (FR-DSH-03). */
import { Router, HttpError, paginate, requireFields } from "../lib/http.ts";
import { all, get, insert, run, tx, update } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { canViewEmployee, employeeScope, requireRole } from "../lib/rbac.ts";
import { guardSelfAction } from "../lib/sod.ts";
import { employeeBrief, EMPLOYEE_SELECT, saveProfilePhoto, invalidateTemplateCache } from "./helpers.ts";
import { randomBytes } from "node:crypto";
import { leaveBalance } from "../lib/attendance.ts";
import { fileUrl } from "../lib/files.ts";

export const employeeRoutes = new Router();

employeeRoutes.get("/api/departments", async (ctx) => {
  const rows = all<any>(
    `SELECT d.*, l.name AS default_location_name,
            (SELECT COUNT(*) FROM employees e WHERE e.department_id = d.id AND e.status='active') AS employee_count
     FROM departments d LEFT JOIN locations l ON l.id = d.default_location_id
     ORDER BY d.name`);
  return ctx.json({ items: rows });
}, { auth: "user" });

/** Daftar jabatan: master (impor AKG) + jabatan lama pada data karyawan. */
employeeRoutes.get("/api/positions", async (ctx) => {
  const rows = all<{ name: string }>(
    `SELECT name FROM positions WHERE is_active = 1
     UNION
     SELECT DISTINCT position AS name FROM employees WHERE position IS NOT NULL AND position != ''
     ORDER BY name`);
  return ctx.json({ items: rows.map((r) => r.name) });
}, { auth: "user" });

employeeRoutes.post("/api/positions", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["name"]);
  const name = String(body.name).trim().slice(0, 100);
  if (name.length < 2) throw new HttpError(422, "Nama jabatan terlalu pendek.", "validation_error");
  run("INSERT OR IGNORE INTO positions(name) VALUES(?)", name);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "position.created", objectType: "position", objectId: name, ip: ctx.ip });
  return ctx.json({ ok: true, name }, 201);
}, { auth: "user" });

employeeRoutes.post("/api/departments", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["code", "name"]);
  const defaultLocationId = body.default_location_id ? Number(body.default_location_id) : null;
  if (defaultLocationId && !get("SELECT id FROM locations WHERE id = ? AND is_active = 1", defaultLocationId)) {
    throw new HttpError(422, "Lokasi default tidak ditemukan atau tidak aktif.", "validation_error");
  }
  const id = insert("departments", {
    code: String(body.code).toUpperCase().slice(0, 20),
    name: String(body.name).slice(0, 100),
    default_location_id: defaultLocationId,
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "department.created", objectType: "department", objectId: id, detail: { ...body, default_location_id: defaultLocationId }, ip: ctx.ip });
  return ctx.json({ id, ok: true }, 201);
}, { auth: "user" });

/** Perbarui divisi: nama dan lokasi kerja default (agar karyawan baru langsung bisa absen). */
employeeRoutes.put("/api/departments/:id", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  const dept = get<any>("SELECT * FROM departments WHERE id = ?", id);
  if (!dept) throw new HttpError(404, "Departemen tidak ditemukan", "not_found");
  const body = await ctx.body();
  const data: any = {};
  if (body.name !== undefined) {
    const name = String(body.name).trim().slice(0, 100);
    if (name.length < 2) throw new HttpError(422, "Nama departemen terlalu pendek.", "validation_error");
    data.name = name;
  }
  if (body.default_location_id !== undefined) {
    const locId = body.default_location_id ? Number(body.default_location_id) : null;
    if (locId && !get("SELECT id FROM locations WHERE id = ? AND is_active = 1", locId)) {
      throw new HttpError(422, "Lokasi default tidak ditemukan atau tidak aktif.", "validation_error");
    }
    data.default_location_id = locId;
  }
  if (Object.keys(data).length) update("departments", id, data);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "department.updated", objectType: "department", objectId: id, detail: data, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });

employeeRoutes.get("/api/employees", async (ctx) => {
  const { page, limit, offset } = paginate(ctx.query, { page: 1, limit: 25, max: 500 });
  const scope = employeeScope(ctx.user!, "e");
  const conds: string[] = [scope.sql];
  const params: any[] = [...scope.params];
  const q = ctx.query;
  if (q.get("search")) { conds.push("(e.name LIKE ? OR e.nip LIKE ? OR e.email LIKE ?)"); const s = `%${q.get("search")}%`; params.push(s, s, s); }
  if (q.get("department_id")) { conds.push("e.department_id = ?"); params.push(Number(q.get("department_id"))); }
  if (q.get("status")) { conds.push("e.status = ?"); params.push(q.get("status")); }
  if (q.get("enrollment_status")) { conds.push("e.enrollment_status = ?"); params.push(q.get("enrollment_status")); }
  const where = conds.join(" AND ");
  const total = get<{ n: number }>(`SELECT COUNT(*) n FROM employees e WHERE ${where}`, ...params)?.n ?? 0;
  const rows = all<any>(
    `SELECT e.*, d.name AS department_name, m.name AS manager_name,
       (SELECT GROUP_CONCAT(l.name, ', ') FROM employee_locations el JOIN locations l ON l.id = el.location_id WHERE el.employee_id = e.id) AS locations,
       (SELECT COUNT(*) FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1) AS active_templates
     FROM employees e
     LEFT JOIN departments d ON d.id = e.department_id
     LEFT JOIN employees m ON m.id = e.manager_id
     WHERE ${where} ORDER BY e.name LIMIT ? OFFSET ?`, ...params, limit, offset);
  return ctx.json({
    items: rows.map((r) => ({ ...employeeBrief(r), phone: r.phone, join_date: r.join_date, resign_date: r.resign_date, manager_name: r.manager_name, locations: r.locations, active_templates: r.active_templates })),
    total, page, limit,
  });
}, { auth: "user" });

employeeRoutes.post("/api/employees", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["nip", "name"]);
  if (get("SELECT id FROM employees WHERE nip = ?", String(body.nip))) throw new HttpError(409, "NIP sudah terdaftar.", "duplicate_nip");
  // Hak akses absensi: karyawan baru otomatis mendapat lokasi kerja.
  // Prioritas: lokasi yang dipilih → lokasi default divisi → lokasi atasan langsung.
  const rawLocationIds: unknown[] = Array.isArray(body.location_ids) ? body.location_ids : [];
  const pickedLocations = rawLocationIds
    .map((x) => Number(x))
    .filter((x) => Number.isFinite(x) && x > 0);
  let locationIds: number[] = Array.from(new Set<number>(pickedLocations));
  if (!locationIds.length && body.department_id) {
    const dl = get<{ default_location_id: number | null }>(
      "SELECT default_location_id FROM departments WHERE id = ?", Number(body.department_id),
    )?.default_location_id;
    if (dl) locationIds = [Number(dl)];
  }
  if (!locationIds.length && body.manager_id) {
    locationIds = all<{ location_id: number }>(
      "SELECT location_id FROM employee_locations WHERE employee_id = ?", Number(body.manager_id),
    ).map((r) => r.location_id);
  }
  const employeeId = tx(() => {
    const id = insert("employees", {
      nip: String(body.nip).slice(0, 30), name: String(body.name).slice(0, 100),
      email: body.email ? String(body.email).toLowerCase().slice(0, 100) : null,
      phone: body.phone ?? null, position: body.position ?? null,
      department_id: body.department_id ? Number(body.department_id) : null,
      manager_id: body.manager_id ? Number(body.manager_id) : null,
      join_date: body.join_date ?? null, timezone: body.timezone ?? null,
      status: "active", enrollment_status: "not_enrolled",
    });
    for (const locId of locationIds) insert("employee_locations", { employee_id: id, location_id: locId });
    return id;
  });
  let account: any = null;
  if (body.create_account && body.email) {
    const tempPassword = body.password || `Fa-${randomBytes(4).toString("hex")}`;
    const allowedRole = ctx.user!.role === "superadmin" && ["employee", "manager", "security", "hrd", "superadmin"].includes(body.role)
      ? body.role
      : (body.role === "manager" ? "manager" : "employee");
    const userId = insert("users", {
      email: String(body.email).toLowerCase(), password_hash: await Bun.password.hash(tempPassword, { algorithm: "argon2id" }),
      role: allowedRole, employee_id: employeeId,
    });
    account = { user_id: userId, email: body.email, temp_password: tempPassword };
  }
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "employee.created", objectType: "employee", objectId: employeeId, detail: { nip: body.nip, name: body.name, account: !!account }, ip: ctx.ip });
  return ctx.json({ id: employeeId, account, message: account ? "Karyawan & akun dibuat. Simpan password sementara." : "Karyawan dibuat." }, 201);
}, { auth: "user" });

employeeRoutes.get("/api/employees/:id", async (ctx) => {
  const id = Number(ctx.params.id);
  if (!canViewEmployee(ctx.user!, id)) throw new HttpError(403, "Akses ditolak", "forbidden");
  const row = get<any>(
    `SELECT e.*, d.name AS department_name, m.name AS manager_name FROM employees e
     LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN employees m ON m.id = e.manager_id WHERE e.id = ?`, id);
  if (!row) throw new HttpError(404, "Karyawan tidak ditemukan", "not_found");
  const locations = all<any>(
    `SELECT l.id, l.name, l.code, l.policy FROM employee_locations el JOIN locations l ON l.id = el.location_id WHERE el.employee_id = ?`, id);
  const shift = get<any>(
    `SELECT sa.*, s.name AS shift_name, s.start_time, s.end_time, s.tolerance_min FROM shift_assignments sa
     JOIN shifts s ON s.id = sa.shift_id WHERE sa.employee_id = ? AND sa.effective_from <= date('now')
     AND (sa.effective_to IS NULL OR sa.effective_to >= date('now')) ORDER BY sa.effective_from DESC LIMIT 1`, id);
  const templates = all<any>(
    `SELECT ft.id, ft.model_version, ft.quality_score, ft.is_active, ft.created_at, ft.review_thumb_ref, c.document_version, c.approved_at
     FROM face_templates ft LEFT JOIN consents c ON c.id = ft.consent_id WHERE ft.employee_id = ? ORDER BY ft.created_at DESC`, id);
  const consent = get<any>("SELECT * FROM consents WHERE employee_id = ? AND revoked_at IS NULL ORDER BY approved_at DESC LIMIT 1", id);
  const faceView = fileUrl(row.photo_ref)
    ?? fileUrl(templates.find((t) => t.is_active && t.review_thumb_ref)?.review_thumb_ref);
  const stats = {
    leave: leaveBalance(id),
    attendance_30d: get<any>(
      `SELECT COUNT(*) AS present, SUM(late_minutes) AS late_minutes, SUM(overtime_minutes) AS overtime_minutes
       FROM attendance_logs WHERE employee_id = ? AND type='in' AND event_time >= ?`,
      id, new Date(Date.now() - 30 * 86400000).toISOString()),
  };
  return ctx.json({
    employee: { ...employeeBrief(row), phone: row.phone, join_date: row.join_date, resign_date: row.resign_date, manager_name: row.manager_name, manager_id: row.manager_id },
    locations,
    shift: shift ?? null,
    templates: templates.map((t) => ({ ...t, is_active: !!t.is_active, review_thumb_url: fileUrl(t.review_thumb_ref) })),
    consent: consent ? { id: consent.id, version: consent.document_version, approved_at: consent.approved_at } : null,
    face_view_url: faceView,
    stats,
  });
}, { auth: "user" });

employeeRoutes.put("/api/employees/:id", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  guardSelfAction(ctx.user!, id, "mengubah data karyawan sendiri", ctx.ip);
  if (!get("SELECT id FROM employees WHERE id = ?", id)) throw new HttpError(404, "Karyawan tidak ditemukan", "not_found");
  const body = await ctx.body();
  const data: any = {};
  for (const key of ["name", "email", "phone", "position", "join_date", "timezone"]) if (body[key] !== undefined) data[key] = body[key];
  if (body.department_id !== undefined) data.department_id = body.department_id == null ? null : Number(body.department_id);
  if (body.manager_id !== undefined) data.manager_id = body.manager_id == null ? null : Number(body.manager_id);
  data.updated_at = new Date().toISOString();
  update("employees", id, data);
  if (Array.isArray(body.location_ids)) {
    const raw: unknown[] = body.location_ids;
    let nextLocations = Array.from(new Set<number>(raw.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0)));
    // Divisi baru otomatis memberi hak absensi lewat lokasi default divisi.
    if (!nextLocations.length && body.department_id) {
      const dl = get<{ default_location_id: number | null }>(
        "SELECT default_location_id FROM departments WHERE id = ?", Number(body.department_id),
      )?.default_location_id;
      if (dl) nextLocations = [Number(dl)];
    }
    run("DELETE FROM employee_locations WHERE employee_id = ?", id);
    for (const locId of nextLocations) insert("employee_locations", { employee_id: id, location_id: locId });
  }
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "employee.updated", objectType: "employee", objectId: id, detail: data, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });

employeeRoutes.post("/api/employees/:id/status", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const id = Number(ctx.params.id);
  guardSelfAction(ctx.user!, id, "mengubah status kepegawaian sendiri", ctx.ip);
  const employee = get<any>("SELECT * FROM employees WHERE id = ?", id);
  if (!employee) throw new HttpError(404, "Karyawan tidak ditemukan", "not_found");
  const body = await ctx.body();
  requireFields(body, ["status"]);
  if (!["active", "inactive", "resigned"].includes(body.status)) throw new HttpError(422, "Status tidak valid.", "validation_error");
  update("employees", id, {
    status: body.status,
    resign_date: body.status === "resigned" ? (body.resign_date || new Date().toISOString().slice(0, 10)) : null,
    updated_at: new Date().toISOString(),
  });
  if (body.status !== "active") {
    run("UPDATE users SET is_active = 0 WHERE employee_id = ?", id);
  }
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "employee.status_changed", objectType: "employee", objectId: id, detail: { status: body.status, resign_date: body.resign_date ?? null }, ip: ctx.ip });
  invalidateTemplateCache();
  return ctx.json({ ok: true, message: body.status === "resigned" ? "Karyawan ditandai resign. Template wajah akan dihapus sesuai kebijakan retensi." : "Status diperbarui." });
}, { auth: "user" });

/** Ringkasan "me" untuk aplikasi mobile karyawan. */
employeeRoutes.get("/api/me/profile", async (ctx) => {
  if (!ctx.user!.employeeId) throw new HttpError(403, "Akun tidak terhubung ke karyawan.", "no_employee");
  const id = ctx.user!.employeeId;
  const row = get<any>(`${EMPLOYEE_SELECT} WHERE e.id = ?`, id);
  const consent = get<any>("SELECT * FROM consents WHERE employee_id = ? AND revoked_at IS NULL ORDER BY approved_at DESC LIMIT 1", id);
  return ctx.json({
    employee: employeeBrief(row),
    consent: consent ? { version: consent.document_version, approved_at: consent.approved_at } : null,
    leave: leaveBalance(id),
  });
}, { auth: "user" });

/** Karyawan memperbarui profilnya sendiri (nama, email, telepon, foto). */
employeeRoutes.put("/api/me/profile", async (ctx) => {
  if (!ctx.user!.employeeId) throw new HttpError(403, "Akun tidak terhubung ke karyawan.", "no_employee");
  const id = ctx.user!.employeeId;
  const body = await ctx.body();
  const data: any = {};
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (name.length < 2 || name.length > 100) throw new HttpError(422, "Nama harus 2–100 karakter.", "validation_error");
    data.name = name;
  }
  if (body.phone !== undefined) {
    const phone = body.phone ? String(body.phone).trim() : null;
    if (phone && phone.length > 30) throw new HttpError(422, "Nomor telepon terlalu panjang.", "validation_error");
    data.phone = phone;
  }
  let newEmail: string | null = null;
  if (body.email !== undefined) {
    const email = String(body.email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(422, "Format email tidak valid.", "validation_error");
    const dupUser = get<{ id: number }>("SELECT id FROM users WHERE email = ? AND id != ?", email, ctx.user!.id);
    const dupEmp = get<{ id: number }>("SELECT id FROM employees WHERE email = ? AND id != ?", email, id);
    if (dupUser || dupEmp) throw new HttpError(409, "Email sudah digunakan akun lain.", "email_taken");
    data.email = email;
    newEmail = email;
  }
  if (body.photo !== undefined) {
    if (body.photo === null || body.photo === "") {
      data.photo_ref = null;
    } else {
      const ref = saveProfilePhoto(id, String(body.photo));
      if (!ref) throw new HttpError(422, "Foto tidak valid (JPG/PNG/WebP, maks 1,5 MB).", "invalid_photo");
      data.photo_ref = ref;
    }
  }
  if (!Object.keys(data).length) throw new HttpError(422, "Tidak ada perubahan.", "validation_error");
  data.updated_at = new Date().toISOString();
  update("employees", id, data);
  if (newEmail) run("UPDATE users SET email = ? WHERE id = ?", newEmail, ctx.user!.id);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "employee.self_updated", objectType: "employee", objectId: id, detail: { fields: Object.keys(data) }, ip: ctx.ip });
  const row = get<any>(`${EMPLOYEE_SELECT} WHERE e.id = ?`, id);
  return ctx.json({ ok: true, employee: employeeBrief(row), email: newEmail ?? ctx.user!.email });
}, { auth: "user", rate: 20 });
