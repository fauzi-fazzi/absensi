/** Audit log & pengaturan sistem (FR-DSH-12, US-S02/S03). */
import { Router, HttpError, paginate, requireFields } from "../lib/http.ts";
import { all, get, insert, run, setSetting, setting, tx } from "../db/index.ts";
import { requireRole } from "../lib/rbac.ts";
import { audit } from "../lib/audit.ts";
import { DEFAULT_SETTINGS, UPLOAD_DIR } from "../config.ts";
import { seed } from "../db/seed.ts";
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

export const adminRoutes = new Router();

adminRoutes.get("/api/audit", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const { page, limit, offset } = paginate(ctx.query, { page: 1, limit: 50, max: 200 });
  const conds: string[] = ["1=1"];
  const params: any[] = [];
  const q = ctx.query;
  if (q.get("action")) { conds.push("action LIKE ?"); params.push(`%${q.get("action")}%`); }
  if (q.get("actor")) { conds.push("actor_name LIKE ?"); params.push(`%${q.get("actor")}%`); }
  if (q.get("object_type")) { conds.push("object_type = ?"); params.push(q.get("object_type")); }
  if (q.get("from")) { conds.push("created_at >= ?"); params.push(new Date(q.get("from")! + "T00:00:00").toISOString()); }
  if (q.get("to")) { conds.push("created_at <= ?"); params.push(new Date(q.get("to")! + "T23:59:59").toISOString()); }
  const where = conds.join(" AND ");
  const total = get<{ n: number }>(`SELECT COUNT(*) n FROM audit_logs WHERE ${where}`, ...params)?.n ?? 0;
  const rows = all<any>(`SELECT * FROM audit_logs WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  return ctx.json({ items: rows, total, page, limit });
}, { auth: "user" });

adminRoutes.get("/api/settings", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const rows = all<any>("SELECT key, value, updated_at, updated_by FROM settings ORDER BY key");
  return ctx.json({ items: rows, defaults: DEFAULT_SETTINGS });
}, { auth: "user" });

adminRoutes.put("/api/settings", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const body = await ctx.body();
  if (!body || typeof body !== "object") throw new HttpError(422, "Body harus berupa objek key-value.", "validation_error");
  const changes: Record<string, string> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!(key in DEFAULT_SETTINGS)) continue;
    const str = String(value);
    const before = setting(key);
    if (before !== str) changes[key] = str;
    setSetting(key, str, ctx.user!.id);
  }
  if (Object.keys(changes).length) {
    audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "settings.updated", objectType: "settings", objectId: "global", detail: changes, ip: ctx.ip });
  }
  return ctx.json({ ok: true, updated: Object.keys(changes).length, changes });
}, { auth: "user", rate: 30 });

/* ---------------------- Reset semua data (Super Admin) ------------------- */

/** Tabel yang dikosongkan saat reset. audit_logs TIDAK dihapus (append-only, NFR-SEC-09). */
const RESET_TABLES = [
  "notifications", "refresh_tokens", "used_nonces", "export_jobs", "data_requests",
  "leave_approvals", "leave_requests", "scan_attempts", "attendance_logs", "device_codes", "devices",
  "field_assignments", "employee_locations", "shift_assignments", "face_templates", "consents",
  "users", "employees", "shifts", "locations", "departments", "holidays",
];

function clearUploadDirs() {
  for (const dir of ["profiles", "evidence", "enrollment", "leave", "exports"]) {
    const full = join(UPLOAD_DIR, dir);
    if (!existsSync(full)) continue;
    for (const f of readdirSync(full)) {
      try { unlinkSync(join(full, f)); } catch { /* abaikan */ }
    }
  }
}

adminRoutes.post("/api/admin/reset-data", async (ctx) => {
  requireRole(ctx.user, ["superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["password", "confirm"]);
  if (String(body.confirm).trim().toUpperCase() !== "HAPUS SEMUA DATA") {
    throw new HttpError(422, 'Konfirmasi tidak cocok. Ketik "HAPUS SEMUA DATA" untuk melanjutkan.', "confirm_mismatch");
  }
  const me = get<any>("SELECT * FROM users WHERE id = ?", ctx.user!.id);
  if (!me || !(await Bun.password.verify(String(body.password), me.password_hash))) {
    throw new HttpError(401, "Password salah. Reset dibatalkan.", "invalid_credentials");
  }
  const reseed = body.reseed !== false;
  const adminEmployee = me.employee_id ? get<any>("SELECT * FROM employees WHERE id = ?", me.employee_id) : null;

  audit({
    actorUserId: me.id, actorName: ctx.user!.name, action: "system.reset_data_started",
    objectType: "settings", objectId: "global",
    detail: { mode: reseed ? "reseed" : "empty", keep_audit_log: true }, ip: ctx.ip,
  });

  tx(() => {
    // Tunda pemeriksaan FK sampai akhir transaksi agar urutan hapus aman (termasuk self-ref manager)
    run("PRAGMA defer_foreign_keys = ON");
    for (const table of RESET_TABLES) run(`DELETE FROM ${table}`);
    run("DELETE FROM settings");
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insert("settings", { key: k, value: v });
  });
  clearUploadDirs();

  let message: string;
  if (reseed) {
    await seed(false);
    message = "Semua data direset dan data demo dimuat ulang. Silakan login ulang (superadmin@demo.local / demo1234).";
  } else {
    // Mode kosong: pertahankan akun Super Admin agar tidak terkunci dari sistem
    const employeeId = insert("employees", {
      nip: adminEmployee?.nip ?? "ADMIN-001",
      name: adminEmployee?.name ?? ctx.user!.name,
      email: me.email,
      position: adminEmployee?.position ?? "IT Administrator",
      status: "active",
      enrollment_status: "not_enrolled",
      timezone: adminEmployee?.timezone ?? null,
      join_date: adminEmployee?.join_date ?? new Date().toISOString().slice(0, 10),
    });
    insert("users", {
      email: me.email, password_hash: me.password_hash, role: "superadmin",
      employee_id: employeeId, is_active: 1, mfa_secret: me.mfa_secret ?? null, mfa_enabled: me.mfa_enabled ?? 0,
    });
    message = "Semua data dikosongkan. Akun Super Admin Anda dipertahankan — login ulang lalu buat data dari awal.";
  }

  audit({
    actorUserId: null, actorName: ctx.user!.name, action: "system.reset_data_completed",
    objectType: "settings", objectId: "global",
    detail: { mode: reseed ? "reseed" : "empty" }, ip: ctx.ip,
  });

  return ctx.json({ ok: true, mode: reseed ? "reseed" : "empty", message });
}, { auth: "user", rate: 5 });
