/** Koneksi database + helper query sederhana berbasis bun:sqlite. */
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DB_PATH, DEFAULT_SETTINGS } from "../config.ts";

export const db = new Database(DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

export function migrate() {
  const schema = readFileSync(join(import.meta.dir, "schema.sql"), "utf8");
  db.exec(schema);
  // Migrasi ringan untuk database lama (ALTER diabaikan bila kolom sudah ada)
  for (const stmt of [
    "ALTER TABLE face_templates ADD COLUMN review_thumb_ref TEXT",
    "ALTER TABLE face_templates ADD COLUMN dup_candidate_id INTEGER",
    "ALTER TABLE face_templates ADD COLUMN dup_score REAL",
  ]) {
    try { db.exec(stmt); } catch { /* kolom sudah ada */ }
  }
  const upsert = db.prepare("INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)");
  const tx = db.transaction(() => {
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) upsert.run(k, v);
  });
  tx();
}

export type Row = Record<string, any>;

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
