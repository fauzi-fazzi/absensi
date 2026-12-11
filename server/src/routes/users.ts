/** Manajemen pengguna & peran (role permission) - khusus Super Admin. */
import { Router, HttpError, paginate, requireFields } from "../lib/http.ts";
import { all, get, insert, run, setSetting, update } from "../db/index.ts";
import { requireRole } from "../lib/rbac.ts";
import { PERMISSIONS, ROLES, SUPERADMIN_ONLY, getPermissionMatrix, type PermissionMatrix } from "../lib/permissions.ts";
import { audit } from "../lib/audit.ts";
import { randomToken } from "../lib/crypto.ts";
import { fileUrl } from "../lib/files.ts";

export const userRoutes = new Router();

userRoutes.get("/api/admin/permissions", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const matrix = getPermissionMatrix();
  return ctx.json({
    roles: ROLES,
    items: PERMISSIONS.map((p) => ({ ...p, roles: ROLES.filter((r) => matrix[r].includes(p.key)) })),
    defaults: PERMISSIONS,
    matrix,
  });
}, { auth: "user" });

userRoutes.put("/api/admin/permissions", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const body = await ctx.body();
  const matrix: PermissionMatrix = getPermissionMatrix();
  const validKeys = PERMISSIONS.map((p) => p.key);
  for (const role of ROLES) {
    if (Array.isArray(body?.[role])) matrix[role] = body[role].filter((k: string) => validKeys.includes(k));
  }
  for (const key of ["permissions", "users", "settings"]) {
    if (!matrix.superadmin.includes(key)) matrix.superadmin.push(key);
  }
  // Fitur tertentu tidak boleh diberikan ke peran lain (kebijakan anti-kecurangan).
  for (const role of ROLES) {
    if (role === "superadmin") continue;
    matrix[role] = matrix[role].filter((k) => !SUPERADMIN_ONLY.includes(k));
  }
  for (const key of SUPERADMIN_ONLY) {
    if (!matrix.superadmin.includes(key)) matrix.superadmin.push(key);
  }
  setSetting("role_permissions", JSON.stringify(matrix), ctx.user!.id);
  audit({
    actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "permissions.updated",
    objectType: "settings", objectId: "role_permissions", detail: matrix, ip: ctx.ip,
  });
  return ctx.json({ ok: true, matrix });
}, { auth: "user", rate: 30 });

userRoutes.get("/api/admin/users", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const { page, limit, offset } = paginate(ctx.query, { page: 1, limit: 25, max: 200 });
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  const q = ctx.query;
  if (q.get("search")) { conds.push("(u.email LIKE ? OR u.username LIKE ? OR e.name LIKE ? OR e.nip LIKE ?)"); const s = `%${q.get("search")}%`; params.push(s, s, s, s); }
  if (q.get("role")) { conds.push("u.role = ?"); params.push(q.get("role")); }
  if (q.get("status") === "active") conds.push("u.is_active = 1");
  if (q.get("status") === "inactive") conds.push("u.is_active = 0");
  const where = conds.join(" AND ");
  const total = get<{ n: number }>(
    `SELECT COUNT(*) n FROM users u LEFT JOIN employees e ON e.id = u.employee_id WHERE ${where}`, ...params)?.n ?? 0;
  const rows = all<any>(
    `SELECT u.id, u.email, u.username, u.role, u.is_active, u.mfa_enabled, u.last_login_at, u.created_at,
            u.employee_id, e.name AS employee_name, e.nip, e.position, e.photo_ref, d.name AS department_name
     FROM users u LEFT JOIN employees e ON e.id = u.employee_id
     LEFT JOIN departments d ON d.id = e.department_id
     WHERE ${where} ORDER BY u.role DESC, e.name LIMIT ? OFFSET ?`, ...params, limit, offset);
  return ctx.json({
    items: rows.map((r) => ({
      ...r,
      is_active: !!r.is_active,
      mfa_enabled: !!r.mfa_enabled,
      photo_url: fileUrl(r.photo_ref),
    })),
    total, page, limit,
  });
}, { auth: "user" });

userRoutes.post("/api/admin/users", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["email", "role"]);
  const email = String(body.email).toLowerCase().trim();
  if (!ROLES.includes(body.role)) throw new HttpError(422, "Peran tidak valid.", "validation_error");
  if (get("SELECT id FROM users WHERE email = ?", email)) throw new HttpError(409, "Email sudah digunakan akun lain.", "duplicate_email");
  let employeeId: number | null = body.employee_id ? Number(body.employee_id) : null;
  if (employeeId) {
    const emp = get<any>("SELECT id, name FROM employees WHERE id = ?", employeeId);
    if (!emp) throw new HttpError(404, "Karyawan tidak ditemukan.", "not_found");
    if (get("SELECT id FROM users WHERE employee_id = ?", employeeId)) throw new HttpError(409, "Karyawan ini sudah memiliki akun.", "duplicate_employee");
  }
  const tempPassword = body.password ? String(body.password) : `Fa-${randomToken(4)}`;
  if (tempPassword.length < 8) throw new HttpError(422, "Password minimal 8 karakter.", "weak_password");
  const userId = insert("users", {
    email, password_hash: await Bun.password.hash(tempPassword, { algorithm: "argon2id" }),
    role: body.role, employee_id: employeeId, is_active: 1,
  });
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "user.created", objectType: "user", objectId: userId, detail: { email, role: body.role, employee_id: employeeId }, ip: ctx.ip });
  return ctx.json({ id: userId, email, role: body.role, temp_password: tempPassword, message: "Akun dibuat. Simpan password sementara ini." }, 201);
}, { auth: "user", rate: 30 });

userRoutes.patch("/api/admin/users/:id", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const id = Number(ctx.params.id);
  const target = get<any>("SELECT * FROM users WHERE id = ?", id);
  if (!target) throw new HttpError(404, "Pengguna tidak ditemukan.", "not_found");
  const body = await ctx.body();
  const data: any = {};

  if (body.role !== undefined) {
    if (!ROLES.includes(body.role)) throw new HttpError(422, "Peran tidak valid.", "validation_error");
    if (target.id === ctx.user!.id) throw new HttpError(422, "Anda tidak dapat mengubah peran akun sendiri.", "self_change");
    if (target.role === "superadmin" && body.role !== "superadmin") {
      const others = get<{ n: number }>("SELECT COUNT(*) n FROM users WHERE role='superadmin' AND is_active=1 AND id != ?", target.id)?.n ?? 0;
      if (!others) throw new HttpError(409, "Harus ada minimal satu Super Admin aktif.", "last_superadmin");
    }
    data.role = body.role;
  }
  if (body.is_active !== undefined) {
    const active = !!body.is_active;
    if (target.id === ctx.user!.id && !active) throw new HttpError(422, "Anda tidak dapat menonaktifkan akun sendiri.", "self_change");
    if (target.role === "superadmin" && !active) {
      const others = get<{ n: number }>("SELECT COUNT(*) n FROM users WHERE role='superadmin' AND is_active=1 AND id != ?", target.id)?.n ?? 0;
      if (!others) throw new HttpError(409, "Harus ada minimal satu Super Admin aktif.", "last_superadmin");
    }
    data.is_active = active ? 1 : 0;
    if (!active) run("UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", new Date().toISOString(), id);
  }
  if (body.email !== undefined) {
    const email = String(body.email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(422, "Format email tidak valid.", "validation_error");
    if (get("SELECT id FROM users WHERE email = ? AND id != ?", email, id)) {
      throw new HttpError(409, "Email sudah digunakan akun lain.", "duplicate_email");
    }
    if (target.employee_id && get("SELECT id FROM employees WHERE email = ? AND id != ?", email, target.employee_id)) {
      throw new HttpError(409, "Email sudah digunakan karyawan lain.", "duplicate_email");
    }
    data.email = email;
  }
  if (!Object.keys(data).length) throw new HttpError(422, "Tidak ada perubahan.", "validation_error");
  update("users", id, data);
  if (data.email && target.employee_id) {
    update("employees", target.employee_id, { email: data.email, updated_at: new Date().toISOString() });
    // Wajib login ulang dengan email baru pada sesi berikutnya.
    run("UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", new Date().toISOString(), id);
  }
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "user.updated", objectType: "user", objectId: id, detail: { email: target.email, ...data }, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user", rate: 30 });

userRoutes.post("/api/admin/users/:id/reset-password", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const id = Number(ctx.params.id);
  const target = get<any>("SELECT * FROM users WHERE id = ?", id);
  if (!target) throw new HttpError(404, "Pengguna tidak ditemukan.", "not_found");
  const tempPassword = `Fa-${randomToken(4)}`;
  run("UPDATE users SET password_hash = ? WHERE id = ?", await Bun.password.hash(tempPassword, { algorithm: "argon2id" }), id);
  run("UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", new Date().toISOString(), id);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "user.password_reset", objectType: "user", objectId: id, detail: { email: target.email }, ip: ctx.ip });
  return ctx.json({ temp_password: tempPassword, message: "Password sementara dibuat. Semua sesi pengguna tersebut diputus." });
}, { auth: "user", rate: 30 });
