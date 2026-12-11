/** Pembentuk rekap kehadiran harian/bulanan - dipakai dashboard, laporan, dan export. */
import { all, get } from "../db/index.ts";
import { approvedLeaveOn, employeeTimezone, isHoliday, resolveShift } from "./attendance.ts";
import { addDays, eachDate, isWeekend, monthRange } from "./time.ts";

export type DailyRow = {
  employee_id: number; nip: string; name: string; department: string | null; position: string | null;
  shift_name: string; shift_start: string; shift_end: string;
  in_time: string | null; out_time: string | null; in_event: string | null; out_event: string | null;
  late_minutes: number; early_leave_minutes: number; overtime_minutes: number; work_minutes: number;
  status: string; source: string | null; note: string | null; location: string | null;
};

export type EmployeeRef = { id: number; nip: string; name: string; department_name?: string | null; position?: string | null };

function logsFor(employeeId: number, workDate: string) {
  return all<any>(
    `SELECT al.*, COALESCE(l.name, al.location_label) AS location_name FROM attendance_logs al
     LEFT JOIN locations l ON l.id = al.location_id
     WHERE al.employee_id = ? AND al.work_date = ? ORDER BY al.event_time ASC`,
    employeeId, workDate,
  );
}

/** Ambil log semua karyawan untuk satu tanggal dalam satu query (dibagi per 500 id). */
function logsForMany(employeeIds: number[], workDate: string): Map<number, any[]> {
  const map = new Map<number, any[]>();
  const ids = [...new Set(employeeIds)].filter((id) => Number.isFinite(id) && id > 0);
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const marks = chunk.map(() => "?").join(",");
    const rows = all<any>(
      `SELECT al.*, COALESCE(l.name, al.location_label) AS location_name FROM attendance_logs al
       LEFT JOIN locations l ON l.id = al.location_id
       WHERE al.employee_id IN (${marks}) AND al.work_date = ? ORDER BY al.event_time ASC`,
      ...chunk, workDate,
    );
    for (const row of rows) {
      const list = map.get(row.employee_id) ?? [];
      list.push(row);
      map.set(row.employee_id, list);
    }
  }
  return map;
}

export function dailyRow(employee: EmployeeRef, date: string, logRows?: any[], holidayArg?: { holiday: boolean; name?: string }): DailyRow {
  const tz = employeeTimezone(employee.id);
  const shift = resolveShift(employee.id, date);
  const logs = logRows ?? logsFor(employee.id, date);
  const inLog = logs.find((l) => l.type === "in") ?? null;
  const outLog = [...logs].reverse().find((l) => l.type === "out") ?? null;
  const holiday = holidayArg ?? isHoliday(date);
  const leave = approvedLeaveOn(employee.id, date);

  let status: string;
  let source: string | null = null;
  let note: string | null = null;
  if (outLog) { status = outLog.status; source = outLog.source; note = outLog.notes; }
  else if (inLog) { status = inLog.status; source = inLog.source; note = inLog.notes; }
  else if (leave) { status = "leave"; note = `Izin/cuti ${leave.type}`; }
  else if (holiday.holiday) { status = "holiday"; note = holiday.name ?? "Hari libur"; }
  else if (isWeekend(date)) { status = "off"; note = "Akhir pekan"; }
  else { status = "absent"; note = "Tidak ada absensi"; }

  const late = Math.max(inLog?.late_minutes ?? 0, outLog?.late_minutes ?? 0);
  const early = outLog?.early_leave_minutes ?? 0;
  const overtime = outLog?.overtime_minutes ?? 0;
  let work = outLog?.work_minutes ?? 0;
  if (!work && inLog && outLog) work = Math.max(0, Math.round((Date.parse(outLog.event_time) - Date.parse(inLog.event_time)) / 60000));

  return {
    employee_id: employee.id,
    nip: employee.nip,
    name: employee.name,
    department: employee.department_name ?? null,
    position: employee.position ?? null,
    shift_name: shift.name,
    shift_start: shift.start_time,
    shift_end: shift.end_time,
    in_time: inLog ? localTime(inLog.event_time, tz) : null,
    out_time: outLog ? localTime(outLog.event_time, tz) : null,
    in_event: inLog?.event_time ?? null,
    out_event: outLog?.event_time ?? null,
    late_minutes: late,
    early_leave_minutes: early,
    overtime_minutes: overtime,
    work_minutes: work,
    status, source, note,
    location: inLog?.location_name ?? outLog?.location_name ?? null,
  };
}

function localTime(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
  } catch { return iso.slice(11, 16); }
}

export function dailyRecap(employees: EmployeeRef[], date: string): DailyRow[] {
  const logMap = logsForMany(employees.map((e) => e.id), date);
  const holiday = isHoliday(date);
  return employees.map((e) => dailyRow(e, date, logMap.get(e.id) ?? [], holiday));
}

export type MonthlySummary = {
  employee_id: number; nip: string; name: string; department: string | null;
  work_days: number; present_days: number; late_days: number; absent_days: number;
  leave_days: number; holiday_days: number; overtime_minutes: number; work_minutes: number;
  late_minutes_total: number; avg_in_time: string | null; rows: DailyRow[];
};

export function monthlySummary(employee: EmployeeRef, month: string): MonthlySummary {
  const { start, end } = monthRange(month);
  const dates = eachDate(start, end, 31);
  const rows = dates.map((d) => dailyRow(employee, d));
  const present = rows.filter((r) => r.in_time);
  const lateDays = rows.filter((r) => r.late_minutes > 0 || r.status === "late");
  const absent = rows.filter((r) => r.status === "absent");
  const leave = rows.filter((r) => r.status === "leave");
  const holiday = rows.filter((r) => r.status === "holiday" || r.status === "off");
  const sum = (key: keyof DailyRow) => rows.reduce((a, r) => a + (Number(r[key]) || 0), 0);
  const inTimes = present.map((r) => r.in_time!).filter(Boolean).sort();
  return {
    employee_id: employee.id, nip: employee.nip, name: employee.name, department: employee.department_name ?? null,
    work_days: rows.length - holiday.length,
    present_days: present.length,
    late_days: lateDays.length,
    absent_days: absent.length,
    leave_days: leave.length,
    holiday_days: holiday.length,
    overtime_minutes: sum("overtime_minutes"),
    work_minutes: sum("work_minutes"),
    late_minutes_total: sum("late_minutes"),
    avg_in_time: inTimes.length ? inTimes[Math.floor(inTimes.length / 2)] : null,
    rows,
  };
}

/** Daftar karyawan ber-scope untuk rekap. */
export function scopedEmployees(opts: { department_id?: number | null; location_id?: number | null; employeeIds?: number[] | null; includeInactive?: boolean }): EmployeeRef[] {
  const conds: string[] = [];
  const params: any[] = [];
  if (!opts.includeInactive) conds.push("e.status = 'active'");
  if (opts.department_id) { conds.push("e.department_id = ?"); params.push(opts.department_id); }
  if (opts.location_id) {
    conds.push(`(NOT EXISTS (SELECT 1 FROM employee_locations el WHERE el.employee_id = e.id)
      OR EXISTS (SELECT 1 FROM employee_locations el WHERE el.employee_id = e.id AND el.location_id = ?))`);
    params.push(opts.location_id);
  }
  if (opts.employeeIds) {
    if (!opts.employeeIds.length) return [];
    conds.push(`e.id IN (${opts.employeeIds.map(() => "?").join(",")})`);
    params.push(...opts.employeeIds);
  }
  return all<EmployeeRef>(
    `SELECT e.id, e.nip, e.name, e.position, d.name AS department_name
     FROM employees e LEFT JOIN departments d ON d.id = e.department_id
     ${conds.length ? "WHERE " + conds.join(" AND ") : ""}
     ORDER BY e.name`,
    ...params,
  );
}

export function employeeRef(id: number): EmployeeRef | null {
  return get<EmployeeRef>(
    `SELECT e.id, e.nip, e.name, e.position, d.name AS department_name
     FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.id = ?`, id,
  );
}
