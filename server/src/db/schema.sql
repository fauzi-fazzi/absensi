-- FaceAttend schema v1 — SQLite (Bun). Dirancang agar mudah dimigrasi ke PostgreSQL (lihat docs/ARCHITECTURE.md).
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  default_location_id INTEGER REFERENCES locations(id)
);

-- Master jabatan (diimpor dari daftar jabatan perusahaan)
CREATE TABLE IF NOT EXISTS positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nip TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  position TEXT,
  department_id INTEGER REFERENCES departments(id),
  manager_id INTEGER REFERENCES employees(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','resigned')),
  enrollment_status TEXT NOT NULL DEFAULT 'not_enrolled' CHECK (enrollment_status IN ('not_enrolled','pending_review','enrolled')),
  join_date TEXT,
  resign_date TEXT,
  timezone TEXT,
  photo_ref TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_employees_department ON employees(department_id);
CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(status);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('employee','security','manager','hrd','superadmin')),
  employee_id INTEGER REFERENCES employees(id),
  mfa_secret TEXT,
  mfa_enabled INTEGER NOT NULL DEFAULT 0,
  failed_login_count INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  document_version TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  device_info TEXT,
  ip TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_consents_employee ON consents(employee_id);

CREATE TABLE IF NOT EXISTS face_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  embedding_encrypted BLOB NOT NULL,
  model_version TEXT NOT NULL,
  quality_score REAL,
  consent_id INTEGER REFERENCES consents(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  review_thumb_ref TEXT,
  dup_candidate_id INTEGER,
  dup_score REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deactivated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_templates_employee ON face_templates(employee_id, is_active);

CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  address TEXT,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  radius_m INTEGER NOT NULL DEFAULT 100,
  policy TEXT NOT NULL DEFAULT 'strict' CHECK (policy IN ('strict','flexible')),
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS employee_locations (
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  PRIMARY KEY (employee_id, location_id)
);

CREATE TABLE IF NOT EXISTS field_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  location_id INTEGER REFERENCES locations(id),
  label TEXT,
  lat REAL, lng REAL, radius_m INTEGER DEFAULT 200,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Pengajuan tugas luar oleh karyawan (butuh persetujuan atasan/HRD sebelum aktif)
CREATE TABLE IF NOT EXISTS field_assignment_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  location_id INTEGER REFERENCES locations(id),
  label TEXT,
  lat REAL, lng REAL, radius_m INTEGER NOT NULL DEFAULT 200,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT,
  decision_note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_field_req_employee ON field_assignment_requests(employee_id, status);
CREATE INDEX IF NOT EXISTS idx_field_req_status ON field_assignment_requests(status, created_at DESC);

CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  tolerance_min INTEGER NOT NULL DEFAULT 15,
  break_min INTEGER NOT NULL DEFAULT 60,
  crosses_midnight INTEGER NOT NULL DEFAULT 0,
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS shift_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  shift_id INTEGER NOT NULL REFERENCES shifts(id),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_shift_assign_emp ON shift_assignments(employee_id, effective_from);

-- Rotasi shift bergantian: pola berulang (mis. Pagi 7 hari -> Siang 7 hari -> Malam 7 hari)
CREATE TABLE IF NOT EXISTS shift_rotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  pattern TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS rotation_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  rotation_id INTEGER NOT NULL REFERENCES shift_rotations(id),
  start_date TEXT NOT NULL,
  end_date TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_rotation_emp ON rotation_assignments(employee_id, start_date);

CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'kiosk' CHECK (type IN ('kiosk','mobile')),
  location_id INTEGER REFERENCES locations(id),
  token_hash TEXT,
  signing_secret TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','revoked')),
  app_version TEXT,
  last_seen_at TEXT,
  last_sync_at TEXT,
  pending_queue INTEGER NOT NULL DEFAULT 0,
  camera_health TEXT,
  wipe_requested INTEGER NOT NULL DEFAULT 0,
  template_version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS device_codes (
  code_hash TEXT PRIMARY KEY,
  device_id INTEGER NOT NULL REFERENCES devices(id),
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS attendance_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  type TEXT NOT NULL CHECK (type IN ('in','out')),
  event_time TEXT NOT NULL,
  server_time TEXT NOT NULL,
  work_date TEXT,
  device_id INTEGER REFERENCES devices(id),
  location_id INTEGER REFERENCES locations(id),
  location_label TEXT,
  lat REAL, lng REAL, gps_accuracy REAL,
  match_score REAL,
  liveness_score REAL,
  liveness_mode TEXT,
  liveness_challenge_id INTEGER,
  liveness_duration_ms INTEGER,
  liveness_frames INTEGER,
  evidence_ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('on_time','late','early_leave','overtime','absent','leave','holiday','pending_review')),
  source TEXT NOT NULL DEFAULT 'online' CHECK (source IN ('online','offline','override','mobile')),
  idempotency_key TEXT UNIQUE,
  override_by INTEGER REFERENCES users(id),
  override_reason TEXT,
  notes TEXT,
  work_minutes INTEGER,
  late_minutes INTEGER DEFAULT 0,
  early_leave_minutes INTEGER DEFAULT 0,
  overtime_minutes INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_attendance_emp_time ON attendance_logs(employee_id, event_time DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_time ON attendance_logs(event_time DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_status ON attendance_logs(status);

-- Tantangan liveness sekali pakai yang diterbitkan server (anti-replay)
CREATE TABLE IF NOT EXISTS liveness_challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT UNIQUE NOT NULL,
  user_id INTEGER REFERENCES users(id),
  device_id INTEGER REFERENCES devices(id),
  action TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_liveness_expires ON liveness_challenges(expires_at);

-- Kunci periode payroll (mencegah perubahan data setelah tutup buku)
CREATE TABLE IF NOT EXISTS payroll_locks (
  month TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'locked' CHECK (status IN ('locked','unlocked')),
  reason TEXT,
  locked_by INTEGER REFERENCES users(id),
  locked_at TEXT,
  unlocked_by INTEGER REFERENCES users(id),
  unlocked_at TEXT,
  unlock_reason TEXT
);

CREATE TABLE IF NOT EXISTS scan_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id INTEGER REFERENCES devices(id),
  employee_id INTEGER REFERENCES employees(id),
  location_id INTEGER REFERENCES locations(id),
  result TEXT NOT NULL,
  fail_reason TEXT,
  match_score REAL,
  liveness_score REAL,
  liveness_mode TEXT,
  lat REAL, lng REAL, gps_accuracy REAL,
  event_time TEXT NOT NULL,
  evidence_ref TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_scan_time ON scan_attempts(event_time DESC);

CREATE TABLE IF NOT EXISTS leave_requests (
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
);
CREATE INDEX IF NOT EXISTS idx_leave_status ON leave_requests(status, created_at DESC);

-- Surat digital (izin, tidak berangkat, cuti, sakit, tugas luar, SPL)
CREATE TABLE IF NOT EXISTS permits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  request_type TEXT NOT NULL,
  request_id INTEGER NOT NULL,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  qr_token TEXT UNIQUE NOT NULL,
  pdf_ref TEXT,
  issued_by INTEGER REFERENCES users(id),
  issued_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by INTEGER REFERENCES users(id),
  revoke_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_permits_request ON permits(request_type, request_id);
CREATE INDEX IF NOT EXISTS idx_permits_employee ON permits(employee_id);

-- Master jenis cuti (tahunan & normatif) beserta jatah harinya
CREATE TABLE IF NOT EXISTS leave_types (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  days INTEGER NOT NULL,
  category TEXT NOT NULL DEFAULT 'normative' CHECK (category IN ('annual','normative')),
  requires_document INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS leave_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  leave_id INTEGER NOT NULL REFERENCES leave_requests(id),
  level INTEGER NOT NULL,
  approver_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL CHECK (action IN ('approved','rejected','forwarded','cancelled')),
  comment TEXT,
  acted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS holidays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  is_national INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER,
  actor_name TEXT,
  actor_type TEXT NOT NULL DEFAULT 'user',
  action TEXT NOT NULL,
  object_type TEXT,
  object_id TEXT,
  detail TEXT,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_logs(created_at DESC);-- Append-only (FR-DSH-12 / NFR-SEC-09)
CREATE TRIGGER IF NOT EXISTS audit_logs_no_update BEFORE UPDATE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs append-only: update ditolak'); END;
CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete BEFORE DELETE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs append-only: delete ditolak'); END;

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  body TEXT,
  type TEXT NOT NULL DEFAULT 'info',
  link TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS used_nonces (
  nonce TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS data_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  type TEXT NOT NULL CHECK (type IN ('delete','update','export')),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','done','rejected')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  processed_at TEXT,
  processed_by INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS export_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  report_type TEXT NOT NULL,
  format TEXT NOT NULL,
  params TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','done','failed')),
  file_path TEXT,
  row_count INTEGER,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT
);
