/** Backup harian database (SQLite VACUUM INTO) + pembersihan backup lama. */
import { mkdirSync, readdirSync, statSync, unlinkSync, existsSync } from "node:fs";
import { join } from "node:path";
import { db, settingNum } from "../db/index.ts";
import { DATA_DIR } from "../config.ts";

export function backupDir(): string {
  return join(DATA_DIR, "backups");
}

export function lastBackupAt(): string | null {
  const dir = backupDir();
  if (!existsSync(dir)) return null;
  let newest = 0;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".db")) continue;
    try { newest = Math.max(newest, statSync(join(dir, f)).mtimeMs); } catch { /* abaikan */ }
  }
  return newest ? new Date(newest).toISOString() : null;
}

export function runBackupOnce(): { file: string | null; pruned: number } {
  const dir = backupDir();
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 10);
  const target = join(dir, `faceattend-${stamp}.db`);
  if (!existsSync(target)) {
    const escaped = target.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escaped}'`);
  }

  const keepDays = Math.max(1, Math.round(settingNum("backup_retention_days") || 14));
  const cutoff = Date.now() - keepDays * 86400000;
  let pruned = 0;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".db")) continue;
    const path = join(dir, f);
    try {
      if (statSync(path).mtimeMs < cutoff) { unlinkSync(path); pruned++; }
    } catch { /* abaikan */ }
  }
  return { file: existsSync(target) ? target : null, pruned };
}

export function startBackupJob(intervalMs = 24 * 3600 * 1000) {
  const run = () => {
    try {
      const result = runBackupOnce();
      if (result.file) console.log("[backup] selesai:", result.file, result.pruned ? `(pruned ${result.pruned})` : "");
    } catch (e) { console.error("[backup] gagal:", e); }
  };
  // Backup pertama 1 menit setelah start, lalu setiap 24 jam.
  const initial = setTimeout(run, 60_000);
  initial.unref?.();
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  return timer;
}
