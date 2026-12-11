/** Tantangan liveness sekali pakai yang diterbitkan server (anti-replay). */
import { get, insert, run, setting } from "../db/index.ts";
import { randomToken, sha256 } from "./crypto.ts";

const TTL_SEC = 90;

export function pickLivenessAction(): string {
  const configured = setting("liveness_action") || "smile";
  if (configured !== "auto") return configured;
  const options = ["smile", "blink", "mouth_open"];
  return options[Math.floor(Math.random() * options.length)];
}

export type LivenessChallenge = { id: number; token: string; action: string; expires_in: number };

export function createLivenessChallenge(opts: { userId?: number | null; deviceId?: number | null; ttlSec?: number }): LivenessChallenge {
  const token = randomToken(24);
  const action = pickLivenessAction();
  const ttl = Math.max(30, Math.min(300, opts.ttlSec ?? TTL_SEC));
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const id = insert("liveness_challenges", {
    token_hash: sha256(token),
    user_id: opts.userId ?? null,
    device_id: opts.deviceId ?? null,
    action,
    expires_at: expiresAt,
  });
  return { id, token, action, expires_in: ttl };
}

export type ConsumeResult =
  | { ok: true; id: number; action: string }
  | { ok: false; code: string; message: string };

export function consumeLivenessChallenge(
  token: string,
  opts: { userId?: number | null; deviceId?: number | null } = {},
): ConsumeResult {
  if (!token) return { ok: false, code: "liveness_challenge_required", message: "Tantangan liveness tidak ditemukan. Ulangi scan." };
  const row = get<any>("SELECT * FROM liveness_challenges WHERE token_hash = ?", sha256(token));
  if (!row) return { ok: false, code: "liveness_challenge_invalid", message: "Tantangan liveness tidak valid. Ulangi scan." };
  if (row.used_at) return { ok: false, code: "liveness_challenge_used", message: "Tantangan liveness sudah dipakai. Ulangi scan." };
  if (Date.parse(row.expires_at) < Date.now()) return { ok: false, code: "liveness_challenge_expired", message: "Tantangan liveness kedaluwarsa. Ulangi scan." };
  if (row.user_id != null && row.user_id !== (opts.userId ?? null)) {
    return { ok: false, code: "liveness_challenge_mismatch", message: "Tantangan liveness bukan untuk akun ini." };
  }
  if (row.device_id != null && row.device_id !== (opts.deviceId ?? null)) {
    return { ok: false, code: "liveness_challenge_mismatch", message: "Tantangan liveness bukan untuk perangkat ini." };
  }
  const res = run("UPDATE liveness_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL", new Date().toISOString(), row.id);
  if (!Number(res.changes)) return { ok: false, code: "liveness_challenge_used", message: "Tantangan liveness sudah dipakai. Ulangi scan." };
  return { ok: true, id: row.id, action: String(row.action) };
}

/** Bersihkan tantangan kedaluwarsa (dipanggil job retensi). */
export function cleanupLivenessChallenges(): number {
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const res = run("DELETE FROM liveness_challenges WHERE expires_at < ?", cutoff);
  return Number(res.changes ?? 0);
}
