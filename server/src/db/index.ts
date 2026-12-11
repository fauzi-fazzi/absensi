/** Koneksi database + helper query sederhana berbasis bun:sqlite. */
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DB_PATH, DEFAULT_SETTINGS } from "../config.ts";
import { migrateCorrection } from "./migration-correction.ts";

export const db = new Database(DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

export function migrate() {
  const schema = readFileSync(join(import.meta.dir, "schema.sql"), "utf8");
  db.exec(schema);
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);

  // Kompatibilitas struktural lama (rebuild tabel) dijalankan sebelum migrasi bernomor.
  ensureUserRoleSupport();
  migrateCorrection();
  ensureLeaveRequestSupport();

  const applied = new Set(all<{ version: string }>("SELECT version FROM schema_migrations").map((r) => r.version));
  const migrations: { version: string; statements: string[] }[] = [
    {
      version: "001-baseline",
      statements: [
        "ALTER TABLE face_templates ADD COLUMN review_thumb_ref TEXT",
        "ALTER TABLE face_templates ADD COLUMN dup_candidate_id INTEGER",
        "ALTER TABLE face_templates ADD COLUMN dup_score REAL",
        "ALTER TABLE scan_attempts ADD COLUMN lat REAL",
        "ALTER TABLE scan_attempts ADD COLUMN lng REAL",
        "ALTER TABLE scan_attempts ADD COLUMN gps_accuracy REAL",
        "ALTER TABLE attendance_logs ADD COLUMN location_label TEXT",
        "ALTER TABLE leave_requests ADD COLUMN leave_type_code TEXT",
        "ALTER TABLE leave_requests ADD COLUMN half_day INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE leave_requests ADD COLUMN half_day_period TEXT",
        "ALTER TABLE departments ADD COLUMN default_location_id INTEGER REFERENCES locations(id)",
      ],
    },
    {
      version: "002-security-hardening",
      statements: [
        "ALTER TABLE users ADD COLUMN failed_login_count INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE users ADD COLUMN locked_until TEXT",
        "ALTER TABLE attendance_logs ADD COLUMN liveness_challenge_id INTEGER",
        "ALTER TABLE attendance_logs ADD COLUMN liveness_duration_ms INTEGER",
        "ALTER TABLE attendance_logs ADD COLUMN liveness_frames INTEGER",
      ],
    },
    {
      version: "003-liveness-evidence",
      statements: [
        "ALTER TABLE attendance_logs ADD COLUMN evidence_ref TEXT",
      ],
    },
    {
      version: "004-legacy-import",
      statements: [
        "ALTER TABLE users ADD COLUMN username TEXT",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL",
        "ALTER TABLE employees ADD COLUMN legacy_pin TEXT",
        "ALTER TABLE employees ADD COLUMN legacy_schedule TEXT",
        "ALTER TABLE employees ADD COLUMN legacy_office TEXT",
        `CREATE TABLE IF NOT EXISTS legacy_scans (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          nip TEXT NOT NULL,
          employee_name TEXT,
          pin TEXT,
          department TEXT,
          position TEXT,
          office TEXT,
          scan_time TEXT NOT NULL,
          io_mode TEXT,
          verify_mode TEXT,
          work_code TEXT,
          device_sn TEXT,
          device_name TEXT,
          source_file TEXT,
          imported_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
          UNIQUE (nip, scan_time, io_mode)
        )`,
        "CREATE INDEX IF NOT EXISTS idx_legacy_scans_nip ON legacy_scans(nip, scan_time)",
      ],
    },
  ];
  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;
    for (const stmt of migration.statements) {
      try { db.exec(stmt); } catch { /* kolom sudah ada */ }
    }
    insert("schema_migrations", { version: migration.version });
    console.log(`[migration] ${migration.version} diterapkan.`);
  }

  const upsert = db.prepare("INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)");
  const seedSettings = db.transaction(() => {
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) upsert.run(k, v);
  });
  seedSettings();
}

export type Row = Record<string, any>;

/** Tambahkan peran "security" pada database lama (CHECK constraint perlu rebuild tabel users). */
function ensureUserRoleSupport() {
  const row = get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'");
  if (!row || row.sql.includes("'security'")) return;
  db.exec("PRAGMA foreign_keys = OFF");
  try {
    db.transaction(() => {
      db.exec(`CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('employee','security','manager','hrd','superadmin')),
        employee_id INTEGER REFERENCES employees(id),
        mfa_secret TEXT,
        mfa_enabled INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        last_login_at TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      )`);
      db.exec(`INSERT INTO users_new (id, email, password_hash, role, employee_id, mfa_secret, mfa_enabled, is_active, last_login_at, created_at)
               SELECT id, email, password_hash, role, employee_id, mfa_secret, mfa_enabled, is_active, last_login_at, created_at FROM users`);
      db.exec("DROP TABLE users");
      db.exec("ALTER TABLE users_new RENAME TO users");
    })();
    console.log("[migration] Peran 'security' ditambahkan ke tabel users.");
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}

/** Tambahkan status "pending_security" pada leave_requests (CHECK constraint perlu rebuild tabel). */
function ensureLeaveRequestSupport() {
  const row = get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type='table' AND name='leave_requests'");
  if (!row || (row.sql.includes("pending_security") && row.sql.includes("tidak_berangkat"))) return;
  db.exec("PRAGMA foreign_keys = OFF");
  try {
    db.transaction(() => {
      db.exec(`CREATE TABLE leave_requests_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL REFERENCES employees(id),
        type TEXT NOT NULL CHECK (type IN ('izin','tidak_berangkat','cuti','sakit','koreksi')),
        leave_type_code TEXT,
        half_day INTEGER NOT NULL DEFAULT 0,
        half_day_period TEXT,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        reason TEXT NOT NULL,
        correction_type TEXT,
        correction_time TEXT,
        attachment_ref TEXT,
        target_attendance_id INTEGER REFERENCES attendance_logs(id),
        corrected_type TEXT,
        corrected_time TEXT,
        status TEXT NOT NULL DEFAULT 'pending_l1'
          CHECK (status IN ('pending_l1','pending_security','pending_hrd','approved','rejected','cancelled')),
        current_level INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        decided_at TEXT
      )`);
      db.exec(`INSERT INTO leave_requests_new
        (id, employee_id, type, leave_type_code, half_day, half_day_period, start_date, end_date, reason,
         correction_type, correction_time, attachment_ref, target_attendance_id, corrected_type, corrected_time,
         status, current_level, created_at, decided_at)
        SELECT id, employee_id, type, leave_type_code, half_day, half_day_period, start_date, end_date, reason,
               correction_type, correction_time, attachment_ref, target_attendance_id, corrected_type, corrected_time,
               status, current_level, created_at, decided_at
        FROM leave_requests`);
      db.exec("DROP TABLE leave_requests");
      db.exec("ALTER TABLE leave_requests_new RENAME TO leave_requests");
      db.exec("CREATE INDEX IF NOT EXISTS idx_leave_status ON leave_requests(status, created_at DESC)");
    })();
    console.log("[migration] Status 'pending_security' ditambahkan ke leave_requests.");
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}

export function all<T = Row>(sql: string, ...params: any[]): T[] {
  return db.query(sql).all(...params) as T[];
}
export function get<T = Row>(sql: string, ...params: any[]): T | null {
  return (db.query(sql).get(...params) as T) ?? null;
}
export function run(sql: string, ...params: any[]) {
  return db.query(sql).run(...params);
}
export function insert(table: string, data: Row): number {
  const keys = Object.keys(data);
  const sql = `INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`;
  const res = db.query(sql).run(...keys.map((k) => normalize(data[k])));
  return Number(res.lastInsertRowid);
}
export function update(table: string, id: number, data: Row) {
  const keys = Object.keys(data);
  if (!keys.length) return;
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`;
  db.query(sql).run(...keys.map((k) => normalize(data[k])), id);
}
function normalize(v: any) {
  if (v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  return v;
}

/** Transaksi sinkron. */
export function tx<T>(fn: () => T): T {
  return db.transaction(fn)();
}

/** Pengaturan sistem: baca (string) dengan fallback default. */
export function setting(key: string): string {
  const row = get<{ value: string }>("SELECT value FROM settings WHERE key=?", key);
  return row?.value ?? DEFAULT_SETTINGS[key] ?? "";
}
export function settingNum(key: string): number {
  return Number(setting(key));
}
export function settingBool(key: string): boolean {
  const v = setting(key);
  return v === "1" || v === "true";
}
export function setSetting(key: string, value: string, userId?: number) {
  run(
    `INSERT INTO settings(key, value, updated_at, updated_by) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?)
     ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
    key, value, userId ?? null,
  );
}
