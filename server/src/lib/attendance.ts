/** Logika bisnis absensi: penentuan jenis absen, shift, status, anti-duplikat (FR-ATT). */
import { all, get, setting, settingNum, run } from "../db/index.ts";
import { HttpError } from "./http.ts";
import {
  addDays, daysBetween, localDate, minutesFromHHMM, toZoned, zonedTimeToUtc,
} from "./time.ts";

export type Shift = {
  id: number | null; name: string; start_time: string; end_time: string;
  tolerance_min: number; break_min: number; crosses_midnight: number; timezone: string;
};

const FALLBACK_SHIFT: Shift = {
  id: null, name: "Reguler", start_time: "09:00", end_time: "17:00",
  tolerance_min: 15, break_min: 60, crosses_midnight: 0, timezone: "Asia/Jakarta",
};

export function employeeTimezone(employeeId: number): string {
  const row = get<any>(
    `SELECT COALESCE(e.timezone, l.timezone, ?) tz
     FROM employees e
     LEFT JOIN employee_locations el ON el.employee_id = e.id
     LEFT JOIN locations l ON l.id = el.location_id
     WHERE e.id = ? LIMIT 1`,
    setting("company_timezone") || "Asia/Jakarta", employeeId,
  );
  return row?.tz || setting("company_timezone") || "Asia/Jakarta";
}

/** Shift yang berlaku untuk karyawan pada tanggal lokal tertentu.
 *  Prioritas: (1) rotasi shift bergantian, (2) penugasan shift biasa, (3) shift default. */
export function resolveShift(employeeId: number, dateStr: string): Shift {
  const rot = get<any>(
    `SELECT ra.start_date, sr.pattern FROM rotation_assignments ra
     JOIN shift_rotations sr ON sr.id = ra.rotation_id
     WHERE ra.employee_id = ? AND ra.start_date <= ? AND (ra.end_date IS NULL OR ra.end_date >= ?)
     ORDER BY ra.start_date DESC LIMIT 1`,
    employeeId, dateStr, dateStr,
  );
  if (rot) {
    try {
      const pattern: { shift_id: number; days: number }[] = JSON.parse(rot.pattern);
      const steps = pattern.map((p) => ({ shift_id: Number(p.shift_id), days: Math.max(1, Number(p.days) || 1) })).filter((p) => p.shift_id);
      const cycle = steps.reduce((a, p) => a + p.days, 0);
      if (cycle > 0) {
        let pos = Math.max(0, daysBetween(rot.start_date, dateStr) - 1) % cycle;
        let shiftId: number | null = null;
        for (const p of steps) {
          if (pos < p.days) { shiftId = p.shift_id; break; }
          pos -= p.days;
        }
        if (shiftId) {
          const row = get<any>("SELECT * FROM shifts WHERE id = ?", shiftId);
          if (row) {
            return {
              id: row.id, name: row.name, start_time: row.start_time, end_time: row.end_time,
              tolerance_min: row.tolerance_min, break_min: row.break_min,
              crosses_midnight: row.crosses_midnight, timezone: row.timezone || FALLBACK_SHIFT.timezone,
            };
          }
        }
      }
    } catch { /* pola tidak valid -> lanjut ke penugasan biasa */ }
  }

  const row = get<any>(
    `SELECT s.* FROM shift_assignments sa JOIN shifts s ON s.id = sa.shift_id
     WHERE sa.employee_id = ? AND sa.effective_from <= ?
       AND (sa.effective_to IS NULL OR sa.effective_to >= ?)
     ORDER BY sa.effective_from DESC LIMIT 1`,
    employeeId, dateStr, dateStr,
  );
  if (!row) return { ...FALLBACK_SHIFT };
  return {
    id: row.id, name: row.name, start_time: row.start_time, end_time: row.end_time,
    tolerance_min: row.tolerance_min, break_min: row.break_min,
    crosses_midnight: row.crosses_midnight, timezone: row.timezone || FALLBACK_SHIFT.timezone,
  };
}

export function isHoliday(dateStr: string): { holiday: boolean; name?: string } {
  const row = get<{ name: string }>("SELECT name FROM holidays WHERE date = ?", dateStr);
  return { holiday: !!row, name: row?.name };
}

export function approvedLeaveOn(employeeId: number, dateStr: string): { id: number; type: string } | null {
  return get<any>(
    `SELECT id, type FROM leave_requests
     WHERE employee_id = ? AND start_date <= ? AND end_date >= ? AND status = 'approved' LIMIT 1`,
    employeeId, dateStr, dateStr,
  );
}

/** Jenis absen otomatis berdasarkan log terakhir (FR-ATT-03). */
export function determineType(employeeId: number, atTime: Date, tz: string): "in" | "out" {
  const lookback = new Date(atTime.getTime() - 20 * 3600 * 1000).toISOString();
  const last = get<{ type: string; event_time: string }>(
    `SELECT type, event_time FROM attendance_logs
     WHERE employee_id = ? AND event_time >= ? AND server_time <= ?
     ORDER BY event_time DESC LIMIT 1`,
    employeeId, lookback, atTime.toISOString(),
  );
  const today = localDate(atTime, tz);
  const yesterday = addDays(today, -1);
  const dateOf = (t: string) => localDate(t, tz);
  if (!last) return "in";
  if (last.type === "in") {
    const d = dateOf(last.event_time);
    // shift lintas hari: masih boleh out pada hari kalender berikutnya
    if (d === today || d === yesterday) return "out";
    return "in";
  }
  return "in";
}

export type StatusResult = {
  status: "on_time" | "late" | "early_leave" | "overtime" | "leave" | "holiday" | "pending_review";
  late_minutes: number;
  early_leave_minutes: number;
  overtime_minutes: number;
  work_minutes: number | null;
  note?: string;
};

/** Hitung status kehadiran berdasarkan shift, toleransi, hari libur, izin (FR-ATT-08). */
export function computeStatus(params: {
  employeeId: number; type: "in" | "out"; eventTime: Date; tz: string;
}): StatusResult {
  const { employeeId, type, eventTime, tz } = params;
  const dateStr = localDate(eventTime, tz);
  const z = toZoned(eventTime, tz);
  const nowMin = z.hour * 60 + z.minute;

  const holiday = isHoliday(dateStr);
  const leave = approvedLeaveOn(employeeId, dateStr);
  const base: StatusResult = { status: "on_time", late_minutes: 0, early_leave_minutes: 0, overtime_minutes: 0, work_minutes: null };

  if (leave) return { ...base, status: "leave", note: `Izin/cuti disetujui (#${leave.id} - ${leave.type})` };
  if (holiday.holiday) return { ...base, status: "holiday", note: `Hari libur: ${holiday.name}` };

  const shift = resolveShift(employeeId, dateStr);

  if (type === "in") {
    const lateBy = nowMin - (minutesFromHHMM(shift.start_time) + shift.tolerance_min);
    if (lateBy > 0) return { ...base, status: "late", late_minutes: lateBy, note: `Terlambat ${lateBy} menit dari batas toleransi shift ${shift.name}` };
    return { ...base, status: "on_time", note: `Tepat waktu (shift ${shift.name})` };
  }

  // type === 'out'
  let shiftEndMin = minutesFromHHMM(shift.end_time);
  let endDateStr = dateStr;
  if (shift.crosses_midnight && shiftEndMin <= minutesFromHHMM(shift.start_time)) {
    // akhir shift jatuh pada hari kalender berikutnya
    if (nowMin <= minutesFromHHMM(shift.start_time)) {
      shiftEndMin += 24 * 60;
    } else {
      endDateStr = addDays(dateStr, 1);
      shiftEndMin += 24 * 60;
    }
  }
  // Cari check-in terakhir dalam rentang 20 jam
  const lookback = new Date(eventTime.getTime() - 20 * 3600 * 1000).toISOString();
  const lastIn = get<{ id: number; event_time: string }>(
    `SELECT id, event_time FROM attendance_logs
     WHERE employee_id = ? AND type = 'in' AND event_time >= ? AND event_time <= ?
     ORDER BY event_time DESC LIMIT 1`,
    employeeId, lookback, eventTime.toISOString(),
  );
  let workMinutes: number | null = null;
  if (lastIn) {
    workMinutes = Math.round((eventTime.getTime() - Date.parse(lastIn.event_time)) / 60000);
    if (workMinutes > shift.break_min && shift.break_min > 0) workMinutes -= shift.break_min;
    if (workMinutes < 0) workMinutes = 0;
  }

  const earlyBy = shiftEndMin - nowMin;
  const overBy = nowMin - shiftEndMin;
  const otThreshold = settingNum("overtime_min_minutes");

  if (earlyBy > 0) {
    return {
      status: "early_leave", late_minutes: 0, early_leave_minutes: earlyBy, overtime_minutes: 0,
      work_minutes: workMinutes, note: `Pulang cepat ${earlyBy} menit (shift ${shift.name})`,
    };
  }
  if (overBy >= otThreshold) {
    return {
      status: "overtime", late_minutes: 0, early_leave_minutes: 0, overtime_minutes: overBy,
      work_minutes: workMinutes, note: `Lembur ${overBy} menit (shift ${shift.name})`,
    };
  }
  return { ...base, status: "on_time", work_minutes: workMinutes, note: `Selesai shift ${shift.name}` };
}

/** Sudah ada absen tipe tertentu pada hari kerja yang sama? (satu check-in/out per hari kerja) */
export function alreadyLoggedOnDay(employeeId: number, workDate: string, type: "in" | "out"): boolean {
  return !!get(
    "SELECT 1 x FROM attendance_logs WHERE employee_id = ? AND work_date = ? AND type = ? LIMIT 1",
    employeeId, workDate, type,
  );
}

export type FaceVerdict = "verified" | "gray_zone" | "mismatch" | "other_employee";

/**
 * Hasil verifikasi 1:1 yang juga memeriksa kandidat 1:N.
 * Jika wajah yang discan justru cocok dengan karyawan LAIN (>= ambang) dan lebih
 * mirip daripada template milik akun yang login, absensi ditolak sebagai
 * "wajah milik orang lain" — mencegah satu wajah dipakai untuk akun berbeda.
 */
export function classifyFaceMatch(
  ownScore: number,
  otherBestScore: number | null,
  grayLow: number,
  threshold: number,
): FaceVerdict {
  if (otherBestScore != null && otherBestScore >= threshold && otherBestScore > ownScore) return "other_employee";
  if (ownScore >= threshold) return "verified";
  if (ownScore >= grayLow) return "gray_zone";
  return "mismatch";
}

/** Anti-duplikat & urutan logis (FR-ATT-07). Throw HttpError 409 bila ditolak. */
export function assertNoDuplicate(employeeId: number, type: "in" | "out", atTime: Date, opts: { allowReview?: boolean } = {}): void {
  const windowMin = settingNum("duplicate_window_min");
  const from = new Date(atTime.getTime() - windowMin * 60000).toISOString();
  const dup = get<any>(
    `SELECT id, type FROM attendance_logs
     WHERE employee_id = ? AND type = ? AND event_time >= ? AND event_time <= ? LIMIT 1`,
    employeeId, type, from, atTime.toISOString(),
  );
  if (dup) {
    throw new HttpError(409, `Absen ${type === "in" ? "masuk" : "pulang"} ganda terdeteksi (jendela ${windowMin} menit).`, "duplicate_attendance");
  }
  if (type === "out") {
    const lookback = new Date(atTime.getTime() - 20 * 3600 * 1000).toISOString();
    const last = get<any>(
      `SELECT type FROM attendance_logs WHERE employee_id = ? AND event_time >= ? AND event_time <= ?
       ORDER BY event_time DESC LIMIT 1`,
      employeeId, lookback, atTime.toISOString(),
    );
    if (!last) {
      if (opts.allowReview) return;
      throw new HttpError(409, "Belum ada check-in yang tercatat. Lakukan absen masuk terlebih dahulu atau ajukan koreksi absen.", "no_checkin");
    }
    if (last.type === "out") {
      const lastOut = get<any>(
        `SELECT id FROM attendance_logs WHERE employee_id = ? AND type='out' AND event_time >= ? AND event_time <= ?
         ORDER BY event_time DESC LIMIT 1`,
        employeeId, lookback, atTime.toISOString(),
      );
      if (lastOut && !opts.allowReview) {
        throw new HttpError(409, "Anda sudah melakukan check-out. Absen masuk berikutnya akan tercatat sebagai check-in.", "already_checked_out");
      }
    }
  }
}

/** Cek kuota cuti tahunan (FR-LVE-04). */
export function leaveBalance(employeeId: number, year = new Date().getFullYear()): { quota: number; used: number; remaining: number } {
  const quota = settingNum("leave_annual_quota");
  const rows = all<any>(
    `SELECT start_date, end_date, half_day FROM leave_requests
     WHERE employee_id = ? AND status = 'approved' AND type = 'cuti'
       AND (leave_type_code IS NULL OR leave_type_code = 'CUTI_TAHUNAN')
       AND start_date >= ? AND start_date <= ?`,
    employeeId, `${year}-01-01`, `${year}-12-31`,
  );
  let used = 0;
  for (const r of rows) used += Number(r.half_day) === 1 ? 0.5 : daysBetween(r.start_date, r.end_date);
  return { quota, used, remaining: Math.max(0, quota - used) };
}
