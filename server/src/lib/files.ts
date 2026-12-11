/**
 * URL bertanda tangan untuk berkas di /uploads.
 *
 * Berkas upload (foto profil, bukti scan, lampiran izin, file export) tidak lagi
 * dapat diakses bebas. Setiap URL membawa masa berlaku + HMAC sehingga hanya
 * tautan yang dibuat server yang bisa membuka berkas.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config.ts";

const DEFAULT_TTL_SEC = Number(process.env.FILE_URL_TTL_SEC || 24 * 3600);

function cleanRef(ref: string): string {
  return decodeURIComponent(String(ref ?? ""))
    .replace(/^\/+/, "")
    .replace(/\\/g, "/")
    .replace(/\.\./g, "");
}

function signature(ref: string, exp: number): string {
  return createHmac("sha256", config.jwtSecret).update(`${ref}:${exp}`).digest("base64url").slice(0, 32);
}

/** Bangun URL /uploads bertanda tangan (atau null bila ref kosong). */
export function fileUrl(ref: string | null | undefined, ttlSec = DEFAULT_TTL_SEC): string | null {
  if (!ref) return null;
  const clean = cleanRef(ref);
  if (!clean) return null;
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, ttlSec);
  return `/uploads/${clean}?e=${exp}&s=${signature(clean, exp)}`;
}

/** Validasi tanda tangan & masa berlaku untuk request /uploads. */
export function verifyFileUrl(pathname: string, expRaw: string | null, sig: string | null): boolean {
  if (!expRaw || !sig) return false;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const clean = cleanRef(pathname.replace(/^\/uploads\//, ""));
  if (!clean) return false;
  const a = Buffer.from(String(sig));
  const b = Buffer.from(signature(clean, exp));
  return a.length === b.length && timingSafeEqual(a, b);
}
