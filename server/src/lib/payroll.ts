/** Kunci periode payroll: data kehadiran pada bulan terkunci tidak boleh berubah. */
import { all, get, run } from "../db/index.ts";

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function monthOf(value: string): string {
  return String(value ?? "").slice(0, 7);
}

export function isPayrollLocked(dateOrMonth: string): boolean {
  const month = monthOf(dateOrMonth);
  if (!MONTH_RE.test(month)) return false;
  const row = get<{ status: string }>("SELECT status FROM payroll_locks WHERE month = ?", month);
  return row?.status === "locked";
}

export function lockPayroll(month: string, userId: number, reason: string): void {
  run(
    `INSERT INTO payroll_locks(month, status, reason, locked_by, locked_at, unlocked_by, unlocked_at, unlock_reason)
     VALUES(?, 'locked', ?, ?, ?, NULL, NULL, NULL)
     ON CONFLICT(month) DO UPDATE SET status='locked', reason=excluded.reason, locked_by=excluded.locked_by,
       locked_at=excluded.locked_at, unlocked_by=NULL, unlocked_at=NULL, unlock_reason=NULL`,
    month, reason, userId, new Date().toISOString(),
  );
}

export function unlockPayroll(month: string, userId: number, reason: string): void {
  run(
    `UPDATE payroll_locks SET status='unlocked', unlocked_by=?, unlocked_at=?, unlock_reason=? WHERE month = ?`,
    userId, new Date().toISOString(), reason, month,
  );
}

export function payrollLockState(month: string): { month: string; locked: boolean; reason: string | null; locked_at: string | null; unlocked_at: string | null; unlock_reason: string | null } {
  const row = get<any>("SELECT * FROM payroll_locks WHERE month = ?", month);
  return {
    month,
    locked: row?.status === "locked",
    reason: row?.reason ?? null,
    locked_at: row?.locked_at ?? null,
    unlocked_at: row?.unlocked_at ?? null,
    unlock_reason: row?.unlock_reason ?? null,
  };
}

export function listPayrollLocks(limit = 24) {
  return all<any>("SELECT * FROM payroll_locks ORDER BY month DESC LIMIT ?", Math.max(1, Math.min(120, limit)));
}
