/** Migrasi database untuk koreksi absensi (menghubungkan koreksi ke attendance_logs). */
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { DB_PATH } from "../config.ts";

export function migrateCorrection() {
  const db = new Database(DB_PATH);
  try {
    const cols = db.query("PRAGMA table_info(leave_requests)").all() as any[];
    if (!cols.some(c => c.name === "target_attendance_id")) {
      db.run("ALTER TABLE leave_requests ADD COLUMN target_attendance_id INTEGER REFERENCES attendance_logs(id)");
    }
    if (!cols.some(c => c.name === "corrected_type")) {
      db.run("ALTER TABLE leave_requests ADD COLUMN corrected_type TEXT");
    }
    if (!cols.some(c => c.name === "corrected_time")) {
      db.run("ALTER TABLE leave_requests ADD COLUMN corrected_time TEXT");
    }
    console.log("[migration] Koreksi absensi berhasil ditambahkan ke leave_requests.");
  } catch (e) {
    console.error("[migration] Gagal migrasi koreksi:", e);
  } finally {
    db.close();
  }
}
