/** API client dengan auto-refresh token & tipe respons. */
import { downloadBlob } from "./format";
export type ApiError = { status: number; message: string; code?: string; extra?: any };

const ACCESS_KEY = "fa_access_token";
const REFRESH_KEY = "fa_refresh_token";
const MFA_KEY = "fa_mfa_pending";

let sessionInvalid = false;
const unauthorizedListeners = new Set<() => void>();

/** Dipanggil sekali khi refresh token tidak valid; AuthProvider akan mengarahkan ke login. */
function notifyUnauthorized() {
  if (sessionInvalid) return;
  sessionInvalid = true;
  authStore.clear();
  for (const listener of [...unauthorizedListeners]) {
    try { listener(); } catch { /* abaikan listener yang error */ }
  }
}

/** Berlangganan kegagalan sesi. Mengembalikan fungsi unsubscribe. */
export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => { unauthorizedListeners.delete(listener); };
}

export const authStore = {
  get access() { return localStorage.getItem(ACCESS_KEY); },
  get refresh() { return localStorage.getItem(REFRESH_KEY); },
  get mfaPending() { return localStorage.getItem(MFA_KEY) === "1"; },
  setMfaPending(v: boolean) {
    if (v) localStorage.setItem(MFA_KEY, "1");
    else localStorage.removeItem(MFA_KEY);
  },
  set(access: string, refresh: string) {
    sessionInvalid = false;
    localStorage.setItem(ACCESS_KEY, access);
    localStorage.setItem(REFRESH_KEY, refresh);
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(MFA_KEY);
  },
};

let refreshPromise: Promise<boolean> | null = null;

/** Refresh access token. Dipakai api() dan SSE. */
export async function refreshAccessToken(): Promise<boolean> {
  const refresh = authStore.refresh;
  if (!refresh) { notifyUnauthorized(); return false; }
  try {
    const res = await fetch("/api/auth/refresh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: refresh }),
    });
    if (!res.ok) { notifyUnauthorized(); return false; }
    const data = await res.json();
    authStore.set(data.access_token, data.refresh_token);
    return true;
  } catch {
    // Gagal jaringan: jangan hapus sesi, pemanggil bisa mencoba lagi.
    return false;
  }
}

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: any; deviceToken?: string; raw?: boolean; headers?: Record<string, string> } = {},
): Promise<T> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined && !(opts.body instanceof FormData)) headers["content-type"] = "application/json";
  if (authStore.access) headers["authorization"] = `Bearer ${authStore.access}`;
  if (opts.deviceToken) headers["x-device-token"] = opts.deviceToken;

  const exec = () => fetch(path, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers,
    body: opts.body instanceof FormData ? opts.body : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  const hadAccess = !!authStore.access;
  // Jangan refresh pada alur login/refresh/logout itu sendiri.
  const skipRefresh = /^\/api\/auth\/(login|refresh|logout)(\?|$)/.test(path);
  let res = await exec();
  if (res.status === 401 && !opts.deviceToken && !skipRefresh) {
    const ok = authStore.refresh
      ? await (refreshPromise ??= refreshAccessToken().finally(() => { refreshPromise = null; }))
      : false;
    if (ok) {
      headers["authorization"] = `Bearer ${authStore.access}`;
      res = await exec();
    } else if (hadAccess && !authStore.refresh) {
      // Token hilang/refresh ditolak: beri tahu AuthProvider sekali.
      notifyUnauthorized();
    }
  }
  if (opts.raw) {
    if (!res.ok) throw await toError(res);
    return res as any;
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const err: ApiError = { status: res.status, message: data.error ?? "Terjadi kesalahan", code: data.code, extra: data };
    throw err;
  }
  return data as T;
}

async function toError(res: Response): Promise<ApiError> {
  try {
    const data = await res.json();
    return { status: res.status, message: data.error ?? "Terjadi kesalahan", code: data.code, extra: data };
  } catch {
    return { status: res.status, message: `HTTP ${res.status}` };
  }
}

export function errMsg(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as any).message);
  return String(e);
}

/* ------------------------------- Tipe data ------------------------------- */

export type User = {
  id: number; email: string; role: "employee" | "security" | "manager" | "hrd" | "superadmin";
  employee_id: number | null; employee_name: string | null; nip: string | null; position?: string | null;
  photo_url: string | null; enrollment_status: string | null; department_id: number | null; mfa_enabled: boolean;
  permissions?: string[];
};

export type Employee = {
  id: number; nip: string; name: string; email?: string | null; position?: string | null;
  department_id?: number | null; department_name?: string | null; manager_id?: number | null; manager_name?: string | null;
  status: "active" | "inactive" | "resigned"; enrollment_status: "not_enrolled" | "pending_review" | "enrolled";
  photo_url?: string | null; join_date?: string | null; resign_date?: string | null;
  phone?: string | null; locations?: string | null; active_templates?: number;
};

export type AttendanceLog = {
  id: number; employee_id: number; employee_name: string; nip: string; photo_url: string | null;
  type: "in" | "out"; event_time: string; server_time: string; work_date: string;
  status: string; source: string; match_score: number | null; liveness_score: number | null;
  late_minutes: number; early_leave_minutes: number; overtime_minutes: number; work_minutes: number | null;
  lat: number | null; lng: number | null; gps_accuracy: number | null;
  location_name: string | null; device_name: string | null; notes: string | null; override_reason?: string | null;
  evidence_url?: string | null;
};

export type DailyRow = {
  employee_id: number; nip: string; name: string; department: string | null; position: string | null;
  shift_name: string; in_time: string | null; out_time: string | null;
  late_minutes: number; early_leave_minutes: number; overtime_minutes: number; work_minutes: number;
  status: string; source: string | null; note: string | null; location: string | null;
};

export type LeaveRequest = {
  id: number; employee_id: number; employee_name: string; nip: string; department_name?: string | null;
  type: "izin" | "tidak_berangkat" | "cuti" | "sakit" | "koreksi"; type_label: string; start_date: string; end_date: string;
  days: number; duration_label: string; reason: string;
  status: "pending_l1" | "pending_security" | "pending_hrd" | "approved" | "rejected" | "cancelled";
  current_level: number; created_at: string; decided_at: string | null; attachment_url: string | null;
  half_day?: number; half_day_period?: string | null; permit_code?: string | null; permit_token?: string | null;
  photo_url?: string | null;
};

export type DashboardSummary = {
  date: string; total_employees: number; present: number; on_time: number; late: number; early_leave: number;
  overtime: number; absent: number; leave: number; holiday: number; pending_review: number;
  by_department: { department: string; total: number; present: number; late: number; absent: number; leave: number }[];
  enrollment: { total: number; enrolled: number; pending_review: number; percent: number };
  pending_approvals: number;
  devices: { total: number; online: number; pending_queue: number };
  anomalies: { pending_review: number; rejected_scans_today: number; overrides: number };
  recent: { id: number; type: string; status: string; source: string; event_time: string; employee_name: string; photo_url: string | null }[];
};

export const STATUS_LABEL: Record<string, string> = {
  on_time: "Tepat Waktu", late: "Terlambat", early_leave: "Pulang Cepat", overtime: "Lembur",
  absent: "Alpa", leave: "Izin/Cuti", holiday: "Libur", off: "Libur", pending_review: "Perlu Review",
};

export const STATUS_COLOR: Record<string, string> = {
  on_time: "bg-emerald-100 text-emerald-700", late: "bg-amber-100 text-amber-700",
  early_leave: "bg-orange-100 text-orange-700", overtime: "bg-sky-100 text-sky-700",
  absent: "bg-red-100 text-red-700", leave: "bg-violet-100 text-violet-700",
  holiday: "bg-slate-100 text-slate-600", off: "bg-slate-100 text-slate-500",
  pending_review: "bg-yellow-100 text-yellow-800",
};

export const ROLE_LABEL: Record<string, string> = {
  employee: "Karyawan", security: "Security / Gate", manager: "Manager", hrd: "HRD/Admin", superadmin: "Super Admin",
};

/** Unduh berkas ber-otorisasi (PDF surat, export, dsb.) sebagai blob. */
export async function downloadApiFile(path: string, filename: string): Promise<void> {
  const res = await api<Response>(path, { raw: true });
  downloadBlob(await res.blob(), filename);
}
