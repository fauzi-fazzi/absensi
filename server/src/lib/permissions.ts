/** Matriks izin per peran yang dapat diatur Super Admin (FR-DSH-08). */
import { AsyncLocalStorage } from "node:async_hooks";
import { setting } from "../db/index.ts";
import type { AuthUser, Role } from "./http.ts";

/** Permission aktif untuk request saat ini (dipakai requireRole untuk menghormati grant). */
export const requestPermStore = new AsyncLocalStorage<{ permission: string | null; userId: number | null }>();

export type PermissionDef = {
  key: string;
  module: string;
  description: string;
  roles: Role[];
  paths: string[];
};

export const ROLES: Role[] = ["employee", "security", "manager", "hrd", "superadmin"];

/** Katalog fitur. `paths` dipakai middleware untuk memblokir API saat izin dicabut. */
export const PERMISSIONS: PermissionDef[] = [
  { key: "attend", module: "Absen check-in / check-out", description: "Scan wajah mobile & kiosk", roles: ["employee", "security", "manager", "hrd", "superadmin"], paths: ["/api/attendance/scan", "/api/attendance/last-status"] },
  { key: "my_history", module: "Riwayat absensi pribadi", description: "Lihat kehadiran, lembur, dan status sendiri", roles: ["employee", "security", "manager", "hrd", "superadmin"], paths: ["/api/attendance/history"] },
  { key: "my_dashboard", module: "Beranda karyawan", description: "Ringkasan presensi, pengajuan, dan notifikasi pribadi", roles: ["employee"], paths: [] },
  { key: "my_leave", module: "Ajukan izin / cuti / koreksi", description: "Pengajuan & pembatalan milik sendiri", roles: ["employee", "security", "manager", "hrd", "superadmin"], paths: ["/api/leaves/balance", "/api/leaves/types", "/api/leaves"] },
  { key: "dashboard", module: "Dashboard & rekap tim", description: "Kehadiran tim, tren, dan monitor absensi", roles: ["manager", "hrd", "superadmin"], paths: ["/api/dashboard/summary", "/api/dashboard/trend", "/api/events", "/api/attendance/rekap", "/api/attendance/logs"] },
  { key: "anomalies", module: "Panel anomali & log scan", description: "Scan gagal, pelanggar berulang, dan review absensi tertandai", roles: ["superadmin"], paths: ["/api/dashboard/anomalies", "/api/attendance/scan-attempts"] },
  { key: "override", module: "Override absensi manual", description: "Koreksi kehadiran dengan alasan wajib & audit", roles: ["hrd", "superadmin"], paths: ["/api/attendance/override", "/api/attendance/review"] },
  { key: "leaves_approval", module: "Persetujuan izin/cuti", description: "Keputusan L1 atasan, Security, dan final HRD", roles: ["security", "manager", "hrd", "superadmin"], paths: ["/api/leaves/"] },
  { key: "enrollment", module: "Kelola enrollment wajah", description: "Daftarkan wajah karyawan, review duplikat, hapus template", roles: ["superadmin"], paths: ["/api/enrollment"] },
  { key: "enrollment_review", module: "Review duplikat wajah", description: "Menyetujui/menolak enrollment yang tertahan karena wajah mirip", roles: ["superadmin"], paths: ["/api/enrollment/review"] },
  { key: "enrollment_self", module: "Enrollment wajah sendiri", description: "Self-enrollment karyawan dengan persetujuan biometrik", roles: ["employee", "security", "manager", "hrd", "superadmin"], paths: [] },
  { key: "employees", module: "Kelola karyawan", description: "Data karyawan, departemen, jabatan", roles: ["manager", "hrd", "superadmin"], paths: ["/api/employees", "/api/departments", "/api/positions"] },
  { key: "shifts", module: "Kelola shift & jadwal", description: "Jam kerja, rotasi, penugasan shift", roles: ["hrd", "superadmin"], paths: ["/api/shifts", "/api/shift-assignments", "/api/shift-rotations", "/api/rotation-assignments"] },
  { key: "locations", module: "Lokasi & geofence", description: "Radius kantor dan geofence", roles: ["hrd", "superadmin"], paths: ["/api/locations"] },
  { key: "field_requests", module: "Pengajuan tugas luar", description: "Ajukan & setujui penugasan sementara di luar kantor", roles: ["employee", "manager", "hrd", "superadmin"], paths: ["/api/field-assignments", "/api/field-assignment-requests"] },
  { key: "gate", module: "Gate / izin hari ini", description: "Daftar izin & cuti disetujui untuk pemeriksaan satpam", roles: ["security", "hrd", "superadmin"], paths: ["/api/gate"] },
  { key: "holidays", module: "Hari libur", description: "Kalender libur perusahaan/nasional", roles: ["hrd", "superadmin"], paths: ["/api/holidays"] },
  { key: "reports", module: "Laporan & export", description: "Rekap harian/bulanan dan payroll", roles: ["manager", "hrd", "superadmin"], paths: ["/api/reports", "/api/exports"] },
  { key: "payroll_lock", module: "Kunci periode payroll", description: "Tutup/buka periode agar data tidak berubah setelah dibayar", roles: ["hrd", "superadmin"], paths: ["/api/payroll"] },
  { key: "audit", module: "Lihat audit log", description: "Jejak aksi sensitif", roles: ["superadmin"], paths: ["/api/audit"] },
  { key: "devices", module: "Kelola perangkat kiosk", description: "Registrasi, cabut, remote wipe", roles: ["superadmin"], paths: ["/api/devices", "/api/kiosk"] },
  { key: "users", module: "Kelola pengguna & role", description: "Buat akun, ubah peran, reset password", roles: ["superadmin"], paths: ["/api/admin/users"] },
  { key: "permissions", module: "Atur hak akses peran", description: "Matriks checkbox fitur per peran", roles: ["superadmin"], paths: ["/api/admin/permissions"] },
  { key: "settings", module: "Konfigurasi sistem", description: "Threshold, liveness, retensi, reset data", roles: ["superadmin"], paths: ["/api/settings", "/api/admin/reset-data", "/api/admin/unlock-scan"] },
  { key: "notifications", module: "Notifikasi", description: "Notifikasi in-app", roles: ["employee", "security", "manager", "hrd", "superadmin"], paths: ["/api/notifications"] },
];

/** Izin yang tidak boleh dicabut dari Super Admin agar sistem tidak terkunci. */
export const LOCKED_SUPERADMIN = ["permissions", "users", "settings"];

/**
 * Fitur yang HANYA boleh diakses Super Admin dan tidak dapat diberikan ke peran
 * lain, bahkan lewat matriks izin. Menutup celah HRD/atasan memantau atau
 * memodifikasi bukti kecurangan.
 */
export const SUPERADMIN_ONLY = ["anomalies", "audit", "devices", "enrollment", "enrollment_review", ...LOCKED_SUPERADMIN];

function enforceSuperadminOnly(matrix: PermissionMatrix): PermissionMatrix {
  for (const role of ROLES) {
    if (role === "superadmin") continue;
    matrix[role] = matrix[role].filter((k) => !SUPERADMIN_ONLY.includes(k));
  }
  const superKeys = new Set(matrix.superadmin);
  for (const def of PERMISSIONS) {
    if (SUPERADMIN_ONLY.includes(def.key)) superKeys.add(def.key);
  }
  matrix.superadmin = PERMISSIONS.map((p) => p.key).filter((k) => superKeys.has(k));
  return matrix;
}

export type PermissionMatrix = Record<Role, string[]>;

export function defaultMatrix(): PermissionMatrix {
  const out = {} as PermissionMatrix;
  for (const role of ROLES) out[role] = PERMISSIONS.filter((p) => p.roles.includes(role)).map((p) => p.key);
  return out;
}

export function getPermissionMatrix(): PermissionMatrix {
  const base = defaultMatrix();
  try {
    const raw = setting("role_permissions");
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    for (const role of ROLES) {
      if (Array.isArray(parsed?.[role])) {
        const valid = PERMISSIONS.map((p) => p.key);
        base[role] = parsed[role].filter((k: string) => valid.includes(k));
      }
    }
    // Kompatibilitas matriks lama: fitur baru yang belum dikenal sama sekali pada
    // matriks tersimpan (tidak muncul di peran mana pun) ditambahkan sesuai default.
    // Fitur yang sengaja dicabut dari sebagian peran tetap dihormati.
    const savedKeys = new Set<string>();
    for (const role of ROLES) {
      if (Array.isArray(parsed?.[role])) for (const k of parsed[role]) savedKeys.add(String(k));
    }
    for (const def of PERMISSIONS) {
      if (savedKeys.has(def.key)) continue;
      for (const role of def.roles) {
        if (!base[role].includes(def.key)) base[role].push(def.key);
      }
    }
  } catch { /* gunakan default bila JSON rusak */ }
  for (const key of LOCKED_SUPERADMIN) {
    if (!base.superadmin.includes(key)) base.superadmin.push(key);
  }
  return enforceSuperadminOnly(base);
}

export function permissionsFor(user: Pick<AuthUser, "role">): string[] {
  return getPermissionMatrix()[user.role] ?? [];
}

export function hasPermission(user: AuthUser, key: string): boolean {
  if (user.role === "superadmin" && SUPERADMIN_ONLY.includes(key)) return true;
  const granted = permissionsFor(user);
  return granted.includes(key);
}

/** Petakan path API ke kunci izin (prefix terpanjang menang). */
export function permissionForPath(pathname: string): string | null {
  let best: { key: string; len: number } | null = null;
  for (const p of PERMISSIONS) {
    for (const prefix of p.paths) {
      if (pathname === prefix || pathname.startsWith(prefix + "/") || (prefix.endsWith("/") && pathname.startsWith(prefix))) {
        if (!best || prefix.length > best.len) best = { key: p.key, len: prefix.length };
      }
    }
  }
  return best?.key ?? null;
}
