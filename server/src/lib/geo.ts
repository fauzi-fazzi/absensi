/** Geofencing & geotagging (FR-GEO). */
import { all, get, settingNum } from "../db/index.ts";
import { localDate } from "./time.ts";

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export type GeoLocation = {
  id: number | null; name: string; lat: number; lng: number; radius_m: number;
  policy: "strict" | "flexible"; timezone: string; source: "assignment" | "field" | "device";
};

export type GeoResult = {
  ok: boolean;
  inside: boolean;
  distance_m: number;
  reason?: string;
  location: GeoLocation | null;
  field_assignment_id?: number;
};

/** Lokasi yang diizinkan untuk karyawan (field assignment aktif > lokasi terdaftar > semua lokasi aktif). */
export function allowedLocations(employeeId: number, atTime = new Date()): GeoLocation[] {
  const iso = atTime.toISOString();
  const field = all<any>(
    `SELECT fa.id, fa.label, COALESCE(fa.lat, l.lat) lat, COALESCE(fa.lng, l.lng) lng, fa.radius_m,
            l.name location_name, l.timezone, l.id location_id
     FROM field_assignments fa LEFT JOIN locations l ON l.id = fa.location_id
     WHERE fa.employee_id = ? AND fa.start_at <= ? AND fa.end_at >= ?
       AND COALESCE(fa.lat, l.lat) IS NOT NULL`,
    employeeId, iso, iso,
  );
  const out: GeoLocation[] = field.map((f) => ({
    id: f.location_id, name: f.label || f.location_name || "Tugas Luar", lat: f.lat, lng: f.lng,
    radius_m: f.radius_m ?? 200, policy: "strict", timezone: f.timezone || "Asia/Jakarta", source: "field",
  }));
  const assigned = all<any>(
    `SELECT l.* FROM locations l JOIN employee_locations el ON el.location_id = l.id
     WHERE el.employee_id = ? AND l.is_active = 1`, employeeId,
  );
  // Tanpa penugasan, karyawan TIDAK diizinkan absen di lokasi mana pun (default deny),
  // kecuali divisinya memiliki lokasi kerja default.
  for (const l of assigned) {
    out.push({ id: l.id, name: l.name, lat: l.lat, lng: l.lng, radius_m: l.radius_m, policy: l.policy, timezone: l.timezone, source: "assignment" });
  }
  if (!out.length) {
    const deptLoc = all<any>(
      `SELECT l.* FROM locations l
       JOIN departments d ON d.default_location_id = l.id
       JOIN employees e ON e.department_id = d.id
       WHERE e.id = ? AND l.is_active = 1`, employeeId,
    );
    for (const l of deptLoc) {
      out.push({ id: l.id, name: l.name, lat: l.lat, lng: l.lng, radius_m: l.radius_m, policy: l.policy, timezone: l.timezone, source: "assignment" });
    }
  }
  return out;
}

/** Validasi posisi terhadap geofence + mock location heuristics (FR-GEO-02..04). */
export function validateGeofence(employeeId: number, lat: number, lng: number, accuracy: number | undefined, atTime = new Date()): GeoResult {
  const maxAcc = settingNum("gps_max_accuracy_m");
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return { ok: false, inside: false, distance_m: Infinity, reason: "Koordinat GPS tidak valid.", location: null };
  }
  if (accuracy != null && accuracy > maxAcc) {
    return { ok: false, inside: false, distance_m: 0, reason: `Akurasi GPS terlalu rendah (${Math.round(accuracy)} m > ${maxAcc} m). Cari area terbuka lalu coba lagi.`, location: null };
  }
  const locations = allowedLocations(employeeId, atTime);
  if (!locations.length) {
    return { ok: false, inside: false, distance_m: Infinity, reason: "Belum ada lokasi kerja yang ditetapkan untuk Anda. Hubungi HRD.", location: null };
  }
  const ranked = locations
    .map((loc) => ({ loc, distance: haversineMeters(lat, lng, loc.lat, loc.lng) }))
    .sort((a, b) => a.distance - b.distance);
  const nearest = ranked[0];
  // Lolos bila posisi berada di dalam radius lokasi mana pun yang diizinkan
  // (mis. area tugas luar), bukan hanya lokasi yang kebetulan paling dekat.
  const covering = ranked.find((r) => r.distance <= r.loc.radius_m);
  if (covering) {
    return { ok: true, inside: true, distance_m: covering.distance, location: covering.loc };
  }
  const flexible = ranked.find((r) => r.loc.policy === "flexible");
  if (flexible) {
    return { ok: true, inside: false, distance_m: flexible.distance, reason: "Di luar geofence (kebijakan fleksibel) - ditandai untuk review.", location: flexible.loc };
  }
  return {
    ok: false, inside: false, distance_m: nearest.distance,
    reason: `Anda di luar area kerja ${nearest.loc.name} (${formatDistance(nearest.distance)} dari batas ${nearest.loc.radius_m} m).`,
    location: nearest.loc,
  };
}

export function formatDistance(m: number): string {
  if (!Number.isFinite(m)) return "-";
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

/** Deteksi lompatan lokasi tidak wajar dibanding log absensi terakhir (FR-GEO-04). */
export function speedAnomaly(employeeId: number, lat: number, lng: number, atTime: Date): { suspect: boolean; speed_mps?: number } {
  const last = get<any>(
    "SELECT lat, lng, event_time FROM attendance_logs WHERE employee_id = ? AND lat IS NOT NULL ORDER BY event_time DESC LIMIT 1",
    employeeId,
  );
  if (!last) return { suspect: false };
  const dt = (atTime.getTime() - Date.parse(last.event_time)) / 1000;
  if (dt <= 0 || dt > 6 * 3600) return { suspect: false };
  const dist = haversineMeters(last.lat, last.lng, lat, lng);
  const speed = dist / dt;
  const max = settingNum("gps_max_speed_mps");
  return { suspect: speed > max, speed_mps: speed };
}

/** Helper tanggal lokal lokasi. */
export function locationLocalDate(timezone: string, at: Date | string = new Date()): string {
  return localDate(at, timezone);
}
