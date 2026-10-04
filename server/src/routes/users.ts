/** Manajemen pengguna & peran (role permission) - khusus Super Admin. */
import { Router, HttpError, paginate, requireFields } from "../lib/http.ts";
import { all, get, insert, run, update } from "../db/index.ts";
import { requireRole } from "../lib/rbac.ts";
import { audit } from "../lib/audit.ts";
import { randomToken } from "../lib/crypto.ts";

export const userRoutes = new Router();

const ROLES = ["employee", "manager", "hrd", "superadmin"];

/** Matriks izin per peran (sumber tunggal untuk UI & dokumentasi). */
const PERMISSIONS: { module: string; description: string; roles: string[] }[] = [
  { module: "Absen check-in / check-out", description: "Scan wajah (mobile/kiosk)", roles: ROLES },
  { module: "Riwayat absensi pribadi", description: "Lihat kehadiran, lembur, sisa cuti sendiri", roles: ROLES },
  { module: "Ajukan izin / cuti / koreksi", description: "Pengajuan & pembatalan milik sendiri", roles: ROLES },
  { module: "Dashboard & rekap tim", description: "Kehadiran anggota (manager: departemennya)", roles: ["manager", "hrd", "superadmin"] },
  { module: "Persetujuan L1 (atasan)", description: "Setujui izin/cuti anggota tim", roles: ["manager", "hrd", "superadmin"] },
  { module: "Persetujuan final (HRD)", description: "Keputusan akhir izin/cuti", roles: ["hrd", "superadmin"] },
  { module: "Enrollment & reset wajah", description: "Daftar, review duplikat, hapus template", roles: ["hrd", "superadmin"] },
  { module: "Override absensi manual", description: "Koreksi dengan alasan & audit", roles: ["hrd", "superadmin"] },
  { module: "Kelola shift, lokasi, hari libur", description: "Termasuk rotasi shift bergantian", roles: ["hrd", "superadmin"] },
  { module: "Laporan & export", description: "Rekap harian/bulanan/payroll", roles: ["manager", "hrd", "superadmin"] },
  { module: "Lihat audit log", description: "Jejak aksi sensitif", roles: ["hrd", "superadmin"] },
  { module: "Kelola pengguna & role", description: "Buat akun, ubah peran, reset password", roles: ["superadmin"] },
  { module: "Kelola perangkat kiosk", description: "Registrasi, cabut, remote wipe", roles: ["superadmin"] },
  { module: "Konfigurasi sistem", description: "Threshold, liveness, retensi, reset data", roles: ["superadmin"] },
];

userRoutes.get("/api/admin/permissions", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  return ctx.json({ roles: ROLES, items: PERMISSIONS });
}, { auth: "user" });

userRoutes.get("/api/admin/users", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const { page, limit, offset } = paginate(ctx.query, { page: 1, limit: 25, max: 200 });
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  const q = ctx.query;
  if (q.get("search")) { conds.push("(u.email LIKE ? OR e.name LIKE ? OR e.nip LIKE ?)"); const s = `%${q.get("search")}%`; params.push(s, s, s); }
  if (q.get("role")) { conds.push("u.role = ?"); params.push(q.get("role")); }
  if (q.get("status") === "active") conds.push("u.is_active = 1");
  if (q.get("status") === "inactive") conds.push("u.is_active = 0");
  const where = conds.join(" AND ");
  const total = get<{ n: number }>(
    `SELECT COUNT(*) n FROM users u LEFT JOIN employees e ON e.id = u.employee_id WHERE ${where}`, ...params)?.n ?? 0;
  const rows = all<any>(
    `SELECT u.id, u.email, u.role, u.is_active, u.mfa_enabled, u.last_login_at, u.created_at,
            u.employee_id, e.name AS employee_name, e.nip, e.photo_ref
     FROM users u LEFT JOIN employees e ON e.id = u.employee_id
     WHERE ${where} ORDER BY u.role DESC, e.name LIMIT ? OFFSET ?`, ...params, limit, offset);
  return ctx.json({
    items: rows.map((r) => ({
      ...r,
      is_active: !!r.is_active,
      mfa_enabled: !!r.mfa_enabled,
      photo_url: r.photo_ref ? `/uploads/${r.photo_ref}` : null,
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
  if (!Object.keys(data).length) throw new HttpError(422, "Tidak ada perubahan.", "validation_error");
  update("users", id, data);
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
