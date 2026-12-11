/** Kunci periode payroll: HRD menutup, Super Admin membuka (maker-checker). */
import { Router, HttpError, requireFields } from "../lib/http.ts";
import { requireRole, requireSuperadmin } from "../lib/rbac.ts";
import { audit } from "../lib/audit.ts";
import { MONTH_RE, isPayrollLocked, listPayrollLocks, lockPayroll, payrollLockState, unlockPayroll } from "../lib/payroll.ts";

export const payrollRoutes = new Router();

function assertMonth(month: string) {
  if (!MONTH_RE.test(month)) throw new HttpError(422, "Periode harus berformat YYYY-MM.", "validation_error");
}

payrollRoutes.get("/api/payroll/locks", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const month = ctx.query.get("month");
  if (month) {
    assertMonth(month);
    return ctx.json({ items: [payrollLockState(month)] });
  }
  return ctx.json({ items: listPayrollLocks() });
}, { auth: "user" });

payrollRoutes.get("/api/payroll/locks/:month", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const month = String(ctx.params.month);
  assertMonth(month);
  return ctx.json(payrollLockState(month));
}, { auth: "user" });

payrollRoutes.post("/api/payroll/locks", async (ctx) => {
  requireRole(ctx.user, ["hrd", "superadmin"]);
  const body = await ctx.body();
  requireFields(body, ["month", "reason"]);
  const month = String(body.month);
  assertMonth(month);
  const reason = String(body.reason).trim().slice(0, 300);
  if (reason.length < 5) throw new HttpError(422, "Alasan kunci minimal 5 karakter.", "validation_error");
  if (isPayrollLocked(month)) throw new HttpError(409, `Periode ${month} sudah terkunci.`, "already_locked");
  lockPayroll(month, ctx.user!.id, reason);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "payroll.locked", objectType: "payroll_lock", objectId: month, detail: { reason }, ip: ctx.ip });
  return ctx.json({ ok: true, ...payrollLockState(month) }, 201);
}, { auth: "user", rate: 20 });

payrollRoutes.post("/api/payroll/locks/:month/unlock", async (ctx) => {
  // Buka kunci hanya Super Admin (pemisahan tugas).
  requireSuperadmin(ctx.user);
  const month = String(ctx.params.month);
  assertMonth(month);
  const body = await ctx.body();
  requireFields(body, ["reason"]);
  const reason = String(body.reason).trim().slice(0, 300);
  if (reason.length < 5) throw new HttpError(422, "Alasan buka kunci minimal 5 karakter.", "validation_error");
  const state = payrollLockState(month);
  if (!state.locked) throw new HttpError(409, `Periode ${month} tidak dalam keadaan terkunci.`, "not_locked");
  unlockPayroll(month, ctx.user!.id, reason);
  audit({ actorUserId: ctx.user!.id, actorName: ctx.user!.name, action: "payroll.unlocked", objectType: "payroll_lock", objectId: month, detail: { reason }, ip: ctx.ip });
  return ctx.json({ ok: true, ...payrollLockState(month) });
}, { auth: "user", rate: 20 });
