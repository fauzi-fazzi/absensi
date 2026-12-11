/** Autentikasi: login, refresh, logout, MFA, ganti password (NFR-SEC-07/08). */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { all, get, insert, run } from "../db/index.ts";
import { generateTotpSecret, randomToken, sha256, signJwt, verifyJwt, verifyTotp } from "../lib/crypto.ts";
import { audit } from "../lib/audit.ts";
import { config } from "../config.ts";
import { permissionsFor } from "../lib/permissions.ts";
import { fileUrl } from "../lib/files.ts";
import { setting } from "../db/index.ts";
import { checkLoginLock, registerLoginFailure, clearLoginFailures } from "../lib/loginGuard.ts";

export const authRoutes = new Router();

function userQuery(where: string, ...params: any[]): any {
  return get<any>(
    `SELECT u.*, e.name AS employee_name, e.nip, e.position, e.photo_ref, e.enrollment_status, e.department_id
     FROM users u LEFT JOIN employees e ON e.id = u.employee_id WHERE ${where}`, ...params,
  );
}

function userDto(u: any) {
  return {
    id: u.id,
    email: u.email,
    role: u.role,
    employee_id: u.employee_id,
    employee_name: u.employee_name ?? null,
    nip: u.nip ?? null,
    position: u.position ?? null,
    photo_url: fileUrl(u.photo_ref),
    enrollment_status: u.enrollment_status ?? null,
    department_id: u.department_id ?? null,
    mfa_enabled: !!u.mfa_enabled,
    permissions: permissionsFor({ role: u.role }),
  };
}

function issueTokens(user: any, opts: { mfaPending?: boolean } = {}) {
  const access = signJwt({
    sub: user.id, role: user.role, emp: user.employee_id,
    name: user.employee_name ?? user.email, typ: "access",
    mfa_pending: !!opts.mfaPending,
  }, config.accessTokenTtlSec);
  const refresh = randomToken(48);
  insert("refresh_tokens", {
    user_id: user.id,
    token_hash: sha256(refresh),
    expires_at: new Date(Date.now() + config.refreshTokenTtlSec * 1000).toISOString(),
  });
  return { access_token: access, refresh_token: refresh, expires_in: config.accessTokenTtlSec };
}

authRoutes.post("/api/auth/login", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["email", "password"]);
  const identifier = String(body.email).trim();
  const email = identifier.toLowerCase();
  const u = get<any>(
    `SELECT u.*, e.name AS employee_name, e.nip, e.position, e.photo_ref, e.enrollment_status, e.department_id
     FROM users u LEFT JOIN employees e ON e.id = u.employee_id
     WHERE lower(u.email) = ? OR u.username = ?
        OR (u.employee_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM employees e2 WHERE e2.id = u.employee_id AND (e2.nip = ? OR e2.legacy_pin = ?)
        ))
     LIMIT 1`, email, identifier, identifier, identifier);
  const fail = (msg: string, code = "invalid_credentials") => {
    audit({ action: "auth.login_failed", detail: { identifier }, ip: ctx.ip, userAgent: ctx.headers.get("user-agent") ?? undefined });
    throw new HttpError(401, msg, code);
  };
  if (!u || !u.is_active) fail("Email/username atau password salah.");
  const lock = checkLoginLock(u);
  if (lock.locked) {
    audit({ action: "auth.login_locked", detail: { email, retry_after_sec: lock.retryAfterSec }, ip: ctx.ip, userAgent: ctx.headers.get("user-agent") ?? undefined });
    throw new HttpError(429, `Akun terkunci sementara. Coba lagi dalam ${lock.retryAfterSec} detik.`, "account_locked", { retry_after_sec: lock.retryAfterSec });
  }
  const failedAttempt = (message: string, code = "invalid_credentials") => {
    const state = registerLoginFailure(u.id);
    audit({ actorUserId: u.id, actorName: u.employee_name ?? u.email, action: "auth.login_failed", detail: { email, locked: state.locked }, ip: ctx.ip, userAgent: ctx.headers.get("user-agent") ?? undefined });
    if (state.locked) {
      throw new HttpError(429, `Terlalu banyak percobaan. Akun terkunci ${Math.round(state.retryAfterSec / 60)} menit.`, "account_locked", { retry_after_sec: state.retryAfterSec });
    }
    throw new HttpError(401, message, code);
  };
  if (!(await Bun.password.verify(String(body.password), u.password_hash))) failedAttempt("Email/username atau password salah.");
  if (body.mfa_code) {
    if (!u.mfa_enabled || !u.mfa_secret || !verifyTotp(u.mfa_secret, String(body.mfa_code))) failedAttempt("Kode MFA tidak valid.", "invalid_mfa");
  } else if (u.mfa_enabled) {
    throw new HttpError(401, "Kode MFA diperlukan.", "mfa_required");
  }
  clearLoginFailures(u.id);
  run("UPDATE users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", u.id);
  audit({ actorUserId: u.id, actorName: u.employee_name ?? u.email, action: "auth.login", objectType: "user", objectId: u.id, ip: ctx.ip, userAgent: ctx.headers.get("user-agent") ?? undefined });
  const privileged = ["superadmin", "hrd"].includes(u.role);
  if (privileged && setting("require_mfa_privileged") === "1" && !u.mfa_enabled) {
    return ctx.json({
      ...issueTokens(u, { mfaPending: true }),
      mfa_setup_required: true,
      user: userDto(u),
    });
  }
  return ctx.json({ ...issueTokens(u), user: userDto(u) });
}, { auth: "none", rate: 10 });

authRoutes.post("/api/auth/refresh", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["refresh_token"]);
  const row = get<any>("SELECT * FROM refresh_tokens WHERE token_hash = ?", sha256(String(body.refresh_token)));
  if (!row || row.revoked_at || Date.parse(row.expires_at) < Date.now()) {
    throw new HttpError(401, "Refresh token tidak valid atau kedaluwarsa.", "invalid_refresh");
  }
  const u = userQuery("u.id = ?", row.user_id);
  if (!u || !u.is_active) throw new HttpError(401, "Akun tidak aktif.", "inactive_user");
  run("UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?", new Date().toISOString(), row.id);
  const privileged = ["superadmin", "hrd"].includes(u.role);
  if (privileged && setting("require_mfa_privileged") === "1" && !u.mfa_enabled) {
    return ctx.json({ ...issueTokens(u, { mfaPending: true }), mfa_setup_required: true, user: userDto(u) });
  }
  return ctx.json({ ...issueTokens(u), user: userDto(u) });
}, { auth: "none", rate: 30 });

authRoutes.post("/api/auth/logout", async (ctx) => {
  const body = await ctx.body().catch(() => ({} as any));
  if (body?.refresh_token) {
    run("UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ?", new Date().toISOString(), sha256(String(body.refresh_token)));
  }
  if (ctx.user) audit({ actorUserId: ctx.user.id, actorName: ctx.user.name, action: "auth.logout", ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "none" });

authRoutes.get("/api/auth/me", async (ctx) => {
  const u = get<any>(
    `SELECT u.*, e.name AS employee_name, e.nip, e.position, e.photo_ref, e.enrollment_status, e.department_id
     FROM users u LEFT JOIN employees e ON e.id = u.employee_id WHERE u.id = ?`, ctx.user!.id);
  const unread = get<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND is_read = 0", ctx.user!.id);
  return ctx.json({ user: userDto(u), unread_notifications: unread?.n ?? 0 });
}, { auth: "user" });

authRoutes.post("/api/auth/password", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["current_password", "new_password"]);
  if (String(body.new_password).length < 8) throw new HttpError(422, "Password baru minimal 8 karakter.", "weak_password");
  const u = get<any>("SELECT * FROM users WHERE id = ?", ctx.user!.id);
  if (!(await Bun.password.verify(String(body.current_password), u.password_hash))) {
    throw new HttpError(401, "Password saat ini salah.", "invalid_credentials");
  }
  run("UPDATE users SET password_hash = ? WHERE id = ?", await Bun.password.hash(String(body.new_password), { algorithm: "argon2id" }), u.id);
  run("UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", new Date().toISOString(), u.id);
  audit({ actorUserId: u.id, actorName: ctx.user!.name, action: "auth.password_changed", objectType: "user", objectId: u.id, ip: ctx.ip });
  return ctx.json({ ok: true, message: "Password diperbarui. Silakan login ulang." });
}, { auth: "user", rate: 10 });

/* ----------------------------------- MFA ---------------------------------- */

authRoutes.post("/api/auth/mfa/setup", async (ctx) => {
  const secret = generateTotpSecret();
  run("UPDATE users SET mfa_secret = ?, mfa_enabled = 0 WHERE id = ?", secret, ctx.user!.id);
  const url = `otpauth://totp/FaceAttend:${encodeURIComponent(ctx.user!.email)}?secret=${secret}&issuer=FaceAttend`;
  return ctx.json({ secret, otpauth_url: url, note: "Scan QR di aplikasi authenticator, lalu verifikasi kode untuk mengaktifkan." });
}, { auth: "user" });

authRoutes.post("/api/auth/mfa/enable", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["code"]);
  const u = get<any>("SELECT * FROM users WHERE id = ?", ctx.user!.id);
  if (!u.mfa_secret || !verifyTotp(u.mfa_secret, String(body.code))) throw new HttpError(422, "Kode MFA tidak valid.", "invalid_mfa");
  run("UPDATE users SET mfa_enabled = 1 WHERE id = ?", u.id);
  audit({ actorUserId: u.id, actorName: ctx.user!.name, action: "auth.mfa_enabled", objectType: "user", objectId: u.id, ip: ctx.ip });
  // Terbitkan token baru tanpa status "pending" agar pengguna bisa langsung memakai aplikasi.
  const full = userQuery("u.id = ?", u.id);
  return ctx.json({ ok: true, ...issueTokens(full), user: userDto(full) });
}, { auth: "user" });

authRoutes.post("/api/auth/mfa/disable", async (ctx) => {
  const body = await ctx.body();
  requireFields(body, ["code"]);
  const u = get<any>("SELECT * FROM users WHERE id = ?", ctx.user!.id);
  if (["superadmin", "hrd"].includes(u.role) && setting("require_mfa_privileged") === "1") {
    throw new HttpError(422, "MFA wajib untuk peran Anda dan tidak dapat dinonaktifkan.", "mfa_required");
  }
  if (!u.mfa_enabled || !u.mfa_secret || !verifyTotp(u.mfa_secret, String(body.code))) throw new HttpError(422, "Kode MFA tidak valid.", "invalid_mfa");
  run("UPDATE users SET mfa_enabled = 0, mfa_secret = NULL WHERE id = ?", u.id);
  audit({ actorUserId: u.id, actorName: ctx.user!.name, action: "auth.mfa_disabled", objectType: "user", objectId: u.id, ip: ctx.ip });
  return ctx.json({ ok: true });
}, { auth: "user" });

export function resolveUser(userId: number): any | null {
  return get<any>(
    `SELECT u.*, e.name AS employee_name, e.photo_ref FROM users u
     LEFT JOIN employees e ON e.id = u.employee_id WHERE u.id = ? AND u.is_active = 1`, userId);
}
