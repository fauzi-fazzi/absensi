/**
 * Pemisahan tugas (separation of duties) — anti-kecurangan.
 *
 * HRD mengelola orang lain, bukan dirinya sendiri. Aksi yang menguntungkan diri
 * sendiri (menyetujui izin sendiri, override absensi sendiri, mengubah data
 * karyawan sendiri, dsb.) hanya boleh dilakukan Super Admin.
 *
 * Super Admin dikecualikan agar sistem tidak terkunci, tetapi percobaan
 * pelanggaran oleh peran lain selalu dicatat di audit log.
 */
import type { AuthUser } from "./http.ts";
import { HttpError } from "./http.ts";
import { audit } from "./audit.ts";

export function isSelfAction(user: AuthUser, employeeId: number | null | undefined): boolean {
  const target = Number(employeeId);
  if (!Number.isFinite(target) || target <= 0) return false;
  return user.employeeId != null && Number(user.employeeId) === target;
}

/**
 * Tolak aksi atas diri sendiri untuk selain Super Admin.
 * @param actionLabel frasa aksi, mis. "menyetujui pengajuan"
 */
export function guardSelfAction(
  user: AuthUser,
  employeeId: number | null | undefined,
  actionLabel: string,
  ip?: string,
): void {
  if (user.role === "superadmin") return;
  if (!isSelfAction(user, employeeId)) return;

  audit({
    actorUserId: user.id,
    actorName: user.name,
    action: "sod.self_action_denied",
    objectType: "employee",
    objectId: user.employeeId,
    detail: { attempted: actionLabel, role: user.role },
    ip,
  });
  throw new HttpError(
    403,
    `Pemisahan tugas: ${actionLabel} untuk diri sendiri hanya dapat dilakukan Super Admin.`,
    "sod_self_action",
  );
}

/** Apakah user boleh bertindak atas nama karyawan lain pada data kehadiran/izin. */
export function canActForEmployee(user: AuthUser, employeeId: number): boolean {
  if (user.role === "superadmin") return true;
  if (isSelfAction(user, employeeId)) return true;
  return user.role === "hrd";
}
