/**
 * Kriptografi: enkripsi template biometrik (AES-256-GCM - NFR-SEC-01),
 * hashing token, JWT HS256, dan TOTP (MFA).
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual, createHash, pbkdf2Sync } from "node:crypto";
import { config } from "../config.ts";

const B64 = (b: Buffer) => b.toString("base64url");
const UNB64 = (s: string) => Buffer.from(s, "base64url");

/* ------------------------------- Biometric ------------------------------- */

const AAD = Buffer.from("faceattend-biometric-v1");

/** Format: [1B versi][12B IV][16B tag][ciphertext] */
export function encryptBiometric(plain: Uint8Array): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", config.masterKey, iv);
  cipher.setAAD(AAD);
  const enc = Buffer.concat([cipher.update(Buffer.from(plain)), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), enc]);
}
export function decryptBiometric(enc: Uint8Array): Buffer {
  const buf = Buffer.from(enc);
  if (buf[0] !== 1) throw new Error("Versi enkripsi tidak dikenal");
  const iv = buf.subarray(1, 13);
  const tag = buf.subarray(13, 29);
  const data = buf.subarray(29);
  const decipher = createDecipheriv("aes-256-gcm", config.masterKey, iv);
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/** Encode/decode embedding float32 <-> base64 (untuk transport & at-rest). */
export function embeddingToBuffer(embedding: number[] | Float32Array): Buffer {
  const f = embedding instanceof Float32Array ? embedding : Float32Array.from(embedding);
  return Buffer.from(f.buffer, f.byteOffset, f.byteLength);
}
export function bufferToEmbedding(buf: Uint8Array): number[] {
  return Array.from(new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4));
}
export function embeddingToBase64(embedding: number[] | Float32Array): string {
  return embeddingToBuffer(embedding).toString("base64");
}
export function base64ToEmbedding(b64: string): number[] {
  return bufferToEmbedding(Buffer.from(b64, "base64"));
}
export function encryptEmbedding(embedding: number[]): Buffer {
  return encryptBiometric(embeddingToBuffer(embedding));
}
export function decryptEmbedding(enc: Uint8Array): number[] {
  return bufferToEmbedding(decryptBiometric(enc));
}

export function l2normalize(v: number[]): number[] {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}
export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < len; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  const d = Math.sqrt(na) * Math.sqrt(nb);
  return d === 0 ? 0 : dot / d;
}

/* --------------------------------- Tokens -------------------------------- */

export function sha256(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a), bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
export function hmacHex(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data).digest("hex");
}
/** Kunci perangkat dari signing secret (HKDF-like via HMAC). */
export function deriveKey(secret: string, info: string, bytes = 32): Buffer {
  const prk = createHmac("sha256", config.jwtSecret).update(secret).digest();
  const out = createHmac("sha256", prk).update(info).digest();
  return out.subarray(0, bytes);
}

/* ----------------------------------- JWT --------------------------------- */

type JwtPayload = Record<string, any>;

export function signJwt(payload: JwtPayload, ttlSec: number): string {
  const header = B64(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const now = Math.floor(Date.now() / 1000);
  const body = B64(Buffer.from(JSON.stringify({ ...payload, iat: now, exp: now + ttlSec })));
  const sig = createHmac("sha256", config.jwtSecret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}
export function verifyJwt(token: string): JwtPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, b, s] = parts;
  const expected = createHmac("sha256", config.jwtSecret).update(`${h}.${b}`).digest("base64url");
  if (!safeEqual(s, expected)) return null;
  try {
    const payload = JSON.parse(UNB64(b).toString("utf8"));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

/* ----------------------------------- TOTP -------------------------------- */

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function generateTotpSecret(): string {
  const buf = randomBytes(20);
  let bits = "", out = "";
  for (const byte of buf) bits += byte.toString(2).padStart(8, "0");
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function base32Decode(s: string): Buffer {
  let bits = "";
  for (const c of s.replace(/=+$/, "").toUpperCase()) {
    const idx = B32.indexOf(c);
    if (idx === -1) continue;
    bits += idx.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
export function totp(secret: string, timeStep = 30, at = Date.now()): string {
  const counter = Math.floor(at / 1000 / timeStep);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 1_000_000).padStart(6, "0");
}
export function verifyTotp(secret: string, code: string, window = 1): boolean {
  const now = Date.now();
  for (let i = -window; i <= window; i++) {
    if (totp(secret, 30, now + i * 30_000) === code) return true;
  }
  return false;
}

/** HMAC-SHA256 payload sync perangkat (FR-OFF / NFR-SEC-12). */
export function signPayload(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

export function pbkdf2(password: string, salt: string, iterations = 100_000, len = 32): Buffer {
  return pbkdf2Sync(password, salt, iterations, len, "sha256");
}
