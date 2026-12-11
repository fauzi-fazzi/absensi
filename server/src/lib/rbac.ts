/** RBAC & pembatasan data per peran (FR-DSH-08, NFR-SEC-07). */
import type { AuthUser, Role } from "./http.ts";
import { HttpError } from "./http.ts";
import { all, get } from "../db/index.ts";
import { hasPermission, requestPermStore } from "./permissions.ts";

export const roleRank: Record<Role, number> = { employee: 1, security: 1, manager: 2, hrd: 3, superadmin: 4 };

export function isAtLeast(user: AuthUser, role: Role): boolean {
  return roleRank[user.role] >= roleRank[role];
}

export function requireRole(user: AuthUser | null, roles: Role[]) {
  if (!user) throw new HttpError(401, "Autentikasi diperlukan", "unauthorized");
  const store = requestPermStore.getStore();
  if (store?.permission && store.userId === user.id && hasPermission(user, store.permission)) return;
  if (!roles.includes(user.role)) throw new HttpError(403, "Anda tidak memiliki akses untuk aksi ini", "forbidden");
}

/**
 * Ketat: hanya Super Admin. Tidak dapat dilewati oleh matriks izin.
 * Dipakai untuk fitur investigasi/anti-kecurangan (audit, anomali, review,
 * perangkat kiosk) agar HRD/atasan tidak bisa mendapatkannya lewat konfigurasi.
 */
export function requireSuperadmin(user: AuthUser | null) {
  if (!user) throw new HttpError(401, "Autentikasi diperlukan", "unauthorized");
  if (user.role !== "superadmin") {
    throw new HttpError(403, "Fitur ini hanya untuk Super Admin", "forbidden");
  }
}

/**
 * Scope visibilitas karyawan:
 * - hrd/superadmin: seluruh organisasi
 * - manager: seluruh departemennya + dirinya
 * - employee: dirinya sendiri
 * Mengembalikan klausa SQL + params untuk tabel employees ber-alias `e`.
 */
export function employeeScope(user: AuthUser, alias = "e"): { sql: string; params: any[] } {
  switch (user.role) {
    case "superadmin":
    case "hrd":
      return { sql: "1=1", params: [] };
    case "manager":
      if (!user.employeeId) return { sql: `${alias}.id = -1`, params: [] };
      return {
        sql: `(${alias}.id = ? OR ${alias}.department_id IN (SELECT department_id FROM employees WHERE id = ?))`,
        params: [user.employeeId, user.employeeId],
      };
    default:
      return { sql: `${alias}.id = ?`, params: [user.employeeId ?? -1] };
  }
}

export function canViewEmployee(user: AuthUser, employeeId: number): boolean {
  if (isAtLeast(user, "hrd")) return true;
  if (user.employeeId === employeeId) return true;
  if (user.role === "manager" && user.employeeId) {
    const row = get<{ n: number }>(
      `SELECT COUNT(*) n FROM employees a JOIN employees b ON a.department_id = b.department_id
       WHERE a.id = ? AND b.id = ?`,
      user.employeeId, employeeId,
    );
    return !!row && row.n > 0;
  }
  return false;
}

/** Peran yang boleh melihat data sensitif (log scan, audit, dsb). */
export const SENSITIVE_ROLES: Role[] = ["hrd", "superadmin"];
export const MANAGEMENT_ROLES: Role[] = ["manager", "hrd", "superadmin"];

export function departmentsOf(user: AuthUser): number[] {
  if (isAtLeast(user, "hrd")) return all<{ id: number }>("SELECT id FROM departments").map((d) => d.id);
  const rows = all<{ department_id: number }>(
    "SELECT DISTINCT department_id FROM employees WHERE id = ? OR manager_id = ?", user.employeeId, user.employeeId,
  );
  return rows.map((r) => r.department_id).filter((x): x is number => x != null);
}
