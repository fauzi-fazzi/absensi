/** Geofence & geolokasi sisi klien (FR-GEO). */
export type GeoPosition = { lat: number; lng: number; accuracy: number; timestamp: number };

export function getPosition(): Promise<GeoPosition> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("Perangkat tidak mendukung GPS."));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, timestamp: pos.timestamp }),
      (err) => {
        const msg = err.code === err.PERMISSION_DENIED
          ? "Izin lokasi ditolak. Aktifkan izin lokasi untuk melakukan absensi."
          : err.code === err.POSITION_UNAVAILABLE
            ? "Lokasi tidak tersedia. Cari area terbuka lalu coba lagi."
            : "Waktu pengambilan lokasi habis. Coba lagi.";
        reject(new Error(msg));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function fmtDistance(m: number): string {
  if (!Number.isFinite(m)) return "-";
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

/** Heuristik deteksi mock location di browser (FR-GEO-04; deteksi penuh di aplikasi native). */
export function geoIntegrityFlags(pos: GeoPosition): string[] {
  const flags: string[] = [];
  const now = Date.now();
  if (!Number.isFinite(pos.accuracy) || pos.accuracy <= 0) flags.push("accuracy_tidak_wajar");
  if (pos.timestamp > now + 60_000 || pos.timestamp < now - 10 * 60_000) flags.push("timestamp_lokasi_menyimpang");
  if ((navigator as any).webdriver) flags.push("browser_otomasi");
  return flags;
}

export function deviceIntegrityFlags(): string[] {
  const flags: string[] = [];
  if ((navigator as any).webdriver) flags.push("webdriver");
  if (!window.isSecureContext && location.hostname !== "localhost") flags.push("koneksi_tidak_aman");
  return flags;
}
