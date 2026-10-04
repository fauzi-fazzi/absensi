# API FaceAttend v1

Base URL: `http://localhost:8787`. Semua respons JSON (kecuali file/SSE). Autentikasi:
- **User:** header `Authorization: Bearer <access_token>`
- **Kiosk:** header `X-Device-Token: <device_token>`; sinkronisasi menambah `X-Signature` (HMAC-SHA256 body mentah).

Error standar: `{ "error": "pesan", "code": "kode_mesin", ...extra }`.

---

## Auth

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| POST | `/api/auth/login` | publik (10/menit) | `{email,password,mfa_code?}` → token + user |
| POST | `/api/auth/refresh` | publik | Rotasi refresh token |
| POST | `/api/auth/logout` | user | Revoke refresh token |
| GET | `/api/auth/me` | user | Profil + jumlah notifikasi |
| POST | `/api/auth/password` | user | `{current_password,new_password}` |
| POST | `/api/auth/mfa/setup` \| `/enable` \| `/disable` | user | TOTP (secret + kode 6 digit) |

Contoh login:

```bash
curl -s -X POST localhost:8787/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"sari@demo.local","password":"demo1234"}'
# { "access_token": "...", "refresh_token": "...", "expires_in": 900, "user": {...} }
```

## Karyawan & Departemen

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| GET | `/api/departments` | user | Daftar + jumlah karyawan |
| POST | `/api/departments` | hrd+ | `{code,name}` |
| GET | `/api/positions` | user | Daftar jabatan unik (untuk autocomplete; jabatan baru bisa diketik manual) |
| GET/POST | `/api/employees` | user (scope) / hrd+ | Filter: `search, department_id, status, enrollment_status, page, limit` |
| POST | `/api/employees` | hrd+ | Buat karyawan; opsional `create_account,role,password,location_ids` → password sementara |
| GET/PUT | `/api/employees/:id` | scope / hrd+ | Detail (lokasi, shift, template, consent, statistik) / update |
| POST | `/api/employees/:id/status` | hrd+ | `{status: active\|inactive\|resigned, resign_date?}` |
| GET | `/api/me/profile` | user | Profil + consent + saldo cuti |

## Enrollment & Consent

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| GET | `/api/enrollment/consent-document` | publik | Dokumen consent versi aktif |
| POST | `/api/enrollment/consent` | user | `{employee_id, document_version, approved}`; tolak → 422 + audit |
| GET | `/api/enrollment/status/:employeeId` | scope | Consent, template, status |
| POST | `/api/enrollment/templates` | user | `{employee_id, embeddings:[{embedding[128],quality,pose}], model_version, quality_score?, profile_photo?, photo_consent?}` → `201 enrolled` / `202 held` (duplikat) |
| POST | `/api/enrollment/review/:employeeId` | hrd+ | `{decision: approve\|reject, comment?}` |
| GET | `/api/enrollment/review` | hrd+ | Daftar enrollment tertahan |
| GET | `/api/enrollment/templates/:employeeId` | scope | Metadata template (tanpa embedding) |
| DELETE | `/api/enrollment/templates/:employeeId?mode=delete\|deactivate` | hrd+ | Reset wajah |
| POST | `/api/enrollment/consent/revoke` | user | `{employee_id}` → nonaktifkan template |

## Absensi

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| POST | `/api/attendance/scan` | user atau device | Inti absensi (lihat contoh) |
| POST | `/api/attendance/override` | hrd+ | `{employee_id,type,event_time,reason}` (alasan ≥ 10 karakter, audit) |
| GET | `/api/attendance/logs` | user (scope) | Filter: `from,to,employee_id,department_id,location_id,device_id,type,status,source,search,page` |
| GET | `/api/attendance/rekap?date=&department_id=&location_id=` | user (scope) | Rekap harian per karyawan |
| GET | `/api/attendance/history?employee_id=&from=&to=` | scope | Riwayat + ringkasan bulanan + saldo cuti |
| GET | `/api/attendance/last-status` | user | Status terakhir + saran in/out + rekap hari ini |
| POST | `/api/attendance/scan-attempts` | user/device | Lapor scan gagal lokal (`result, fail_reason, scores, evidence?`) |
| GET | `/api/attendance/scan-attempts` | manager+ | Daftar log scan gagal/berhasil |

Contoh scan kiosk (device):

```bash
curl -s -X POST localhost:8787/api/attendance/scan \
  -H 'x-device-token: <device_token>' -H 'content-type: application/json' \
  -d '{
    "mode":"kiosk","employee_id":5,"type":"in",
    "embedding":[0.01, "... 128 angka"],
    "match_score":0.91,"liveness_score":0.83,"liveness_mode":"passive",
    "idempotency_key":"uuid","nonce":"uuid","event_time":"2026-10-05T01:02:03Z"
  }'
```

Respons: `{ok, action:"in|out", status:"on_time|late|...", employee, local_date, local_time, late_minutes, work_minutes, message}`.
Kode error penting: `duplicate_attendance` (409), `face_not_recognized`/`face_mismatch`/`liveness_failed`/`outside_geofence`/`gray_zone`/`temporarily_locked` (422/429).

## Kiosk & Sinkronisasi Offline

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| POST | `/api/kiosk/register` | publik | `{code, app_version?}` → `{device_token, signing_secret, location...}` (kode 15 menit, sekali pakai) |
| GET | `/api/kiosk/bootstrap?since=<version>` | device | Template + employees + settings + last logs; `since` → delta/unchanged |
| POST | `/api/kiosk/heartbeat` | device | `{app_version, pending_queue, camera_health}` → `{wipe_requested, server_time}` |
| POST | `/api/sync/attendance` | device + HMAC | `{batch_id, sent_at, logs:[{idempotency_key, employee_id, type, event_time, match_score, liveness_score, monotonic_offset, ...}]}` |

```bash
BODY='{"batch_id":"b1","logs":[{"idempotency_key":"k1","employee_id":6,"type":"in","event_time":"2026-10-05T01:10:00Z","match_score":0.9,"liveness_score":0.8}]}'
SIG=$(python3 -c "import hmac,hashlib;print(hmac.new(b'<signing_secret>', b'''$BODY''', hashlib.sha256).hexdigest())")
curl -s -X POST localhost:8787/api/sync/attendance -H 'x-device-token: <token>' -H "x-signature: $SIG" \
  -H 'content-type: application/json' -d "$BODY"
# { ok, accepted, rejected, results:[{idempotency_key, ok, attendance_id?, status?, flags?}] }
```

## Perangkat Kiosk

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| GET | `/api/devices` | hrd+ | Monitoring (online, antrean, kamera, versi) |
| POST | `/api/devices` | superadmin | `{name, location_id, type}` → kode registrasi |
| POST | `/api/devices/:id/code` | superadmin | Kode baru |
| PATCH | `/api/devices/:id` | superadmin | `{name?, location_id?, status?}` (revoke menghapus token) |
| POST | `/api/devices/:id/wipe` | superadmin | Remote wipe cache template & antrean |

## Shift, Lokasi, Libur

| Method | Path | Akses |
|---|---|---|
| GET/POST/PUT/DELETE | `/api/shifts`, `/api/shifts/:id` | user / hrd+ |
| GET/POST/DELETE | `/api/shift-assignments` | user / hrd+ (`employee_ids[]`, `shift_id`, `effective_from/to`) |
| GET/POST/DELETE | `/api/shift-rotations` | user / hrd+ | Pola rotasi shift bergantian `{name, pattern:[{shift_id,days}]}` |
| GET/POST/DELETE | `/api/rotation-assignments` | user / hrd+ | Penugasan rotasi `{rotation_id, employee_ids[], start_date, end_date?}` |
| GET/POST/PUT | `/api/locations`, `/api/locations/:id` | user / hrd+ |
| GET/POST | `/api/locations/:id/employees` | hrd+ (`{employee_ids, mode:"replace"\|"add"}`) |
| GET/POST/DELETE | `/api/field-assignments` | user / manager+ |
| GET/POST/DELETE | `/api/holidays` | user / hrd+ |

## Izin & Cuti

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| POST | `/api/leaves` | user | `{type: izin\|cuti\|sakit\|koreksi, start_date, end_date, reason, correction_type?, attachment?}` |
| GET | `/api/leaves` | user (scope) | Filter `status,type,employee_id,mine=1` |
| GET | `/api/leaves/:id` | scope | Detail + riwayat approval |
| POST | `/api/leaves/:id/decide` | manager L1 / hrd | `{action: approve\|reject, comment?}` (L1 → diteruskan ke HRD, kecuali koreksi) |
| POST | `/api/leaves/:id/cancel` | pemilik/hrd | Batalkan selama pending |
| GET | `/api/leaves/balance/:employeeId` | scope | `{quota, used, remaining}` |

## Dashboard, Laporan, Sistem

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| GET | `/api/dashboard/summary?date=&department_id=&location_id=` | user (scope) | Ringkasan real-time |
| GET | `/api/dashboard/trend?days=` | user (scope) | Tren harian |
| GET | `/api/dashboard/anomalies?from=&to=` | manager+ | pending review, scan gagal, override, pelanggar berulang |
| GET | `/api/events` | user/device | SSE: `attendance`, `enrollment`, `connected` |
| GET | `/api/reports/:type` | user (scope) | `daily, monthly, late, overtime, absent, payroll` |
| GET | `/api/reports/:type/export?format=csv\|xlsx\|pdf` | user (scope) | File; `async=1` atau > 2000 baris → job (`202`) |
| GET | `/api/reports/all/export` | hrd+ | ZIP semua CSV |
| GET | `/api/exports`, `/api/exports/:id/download` | user | Job export async |
| GET | `/api/audit` | hrd+ | Audit log (append-only) |
| GET/PUT | `/api/settings` | hrd+ / superadmin | Threshold, liveness, retensi, dsb. |
| POST | `/api/admin/reset-data` | superadmin | Reset semua data (factory reset). Body `{password, confirm:"HAPUS SEMUA DATA", reseed:true\|false}`; audit log dipertahankan |
| GET | `/api/admin/users` | superadmin | Daftar akun (search, role, status) |
| POST | `/api/admin/users` | superadmin | Buat akun `{employee_id?, email, role, password?}` → password sementara |
| PATCH | `/api/admin/users/:id` | superadmin | Ubah peran / aktif-nonaktif (guard: self & Super Admin terakhir) |
| POST | `/api/admin/users/:id/reset-password` | superadmin | Password sementara baru + putus semua sesi |
| GET | `/api/admin/permissions` | superadmin | Matriks hak akses per peran |
| GET/POST | `/api/notifications`, `/api/notifications/read` | user | In-app |
| POST/GET | `/api/privacy/requests` | user | Hak subjek data |
| POST | `/api/privacy/requests/:id/process` | hrd+ | Proses (delete → hapus template + revoke consent) |

## Rate Limit

Default 300 req/menit per IP+modul; login 10/menit; scan 120/menit; export 30/menit. Set `DISABLE_RATE_LIMIT=1` untuk pengujian.
