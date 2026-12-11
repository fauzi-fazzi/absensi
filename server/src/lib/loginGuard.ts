/** Lockout login per akun (anti brute force). */
import { get, run, settingNum } from "../db/index.ts";

export type LoginLock = { locked: boolean; retryAfterSec: number; failures: number };

function thresholds() {
  return {
    max: Math.max(1, Math.round(settingNum("login_max_failures") || 5)),
    minutes: Math.max(1, Math.round(settingNum("login_lock_minutes") || 15)),
  };
}

export function checkLoginLock(user: { id: number; locked_until?: string | null; failed_login_count?: number | null }): LoginLock {
  const failures = Number(user.failed_login_count ?? 0);
  const until = user.locked_until ? Date.parse(user.locked_until) : 0;
  const now = Date.now();
  if (until > now) {
    return { locked: true, retryAfterSec: Math.ceil((until - now) / 1000), failures };
  }
  return { locked: false, retryAfterSec: 0, failures };
}

/** Catat kegagalan; bila mencapai batas, akun dikunci sementara. */
export function registerLoginFailure(userId: number): LoginLock {
  const { max, minutes } = thresholds();
  const row = get<{ failed_login_count: number }>("SELECT failed_login_count FROM users WHERE id = ?", userId);
  const failures = Number(row?.failed_login_count ?? 0) + 1;
  if (failures >= max) {
    const until = new Date(Date.now() + minutes * 60_000).toISOString();
    run("UPDATE users SET failed_login_count = 0, locked_until = ? WHERE id = ?", until, userId);
    return { locked: true, retryAfterSec: minutes * 60, failures };
  }
  run("UPDATE users SET failed_login_count = ? WHERE id = ?", failures, userId);
  return { locked: false, retryAfterSec: 0, failures };
}

export function clearLoginFailures(userId: number): void {
  run("UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = ?", userId);
}
