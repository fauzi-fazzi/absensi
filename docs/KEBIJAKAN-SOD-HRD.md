# Kebijakan Pemisahan Tugas (SoD) untuk HRD
## Fitur yang tidak boleh diakses HRD & kontrol anti-kecurangan

| Properti | Nilai |
|---|---|
| Produk | Presensi Face ID — PT Amarilys Karisma Gemilang |
| Versi | 1.0 |
| Tanggal | 10 Desember 2026 |
| Status | Aktif (bagian B sudah diterapkan di kode) |

---

## 1. Prinsip

1. **HRD mengelola orang lain, bukan dirinya sendiri.** Semua aksi yang menguntungkan diri sendiri (absensi, izin, wajah, data karyawan) harus lewat **Super Admin**.
2. **Perubahan yang memengaruhi payroll butuh persetujuan kedua.** Geofence, shift, hari libur, dan tanggal masuk bisa mengubah status hadir/alpa; HRD boleh mengusulkan, Super Admin menyetujui.
3. **Deny by default.** HRD hanya mendapat fitur yang memang tugasnya.
4. **Semua penolakan dicatat.** Percobaan HRD menyetujui/mengubah datanya sendiri masuk audit (`sod.self_action_denied`).
5. **Tidak ada penghapusan jejak.** `audit_logs` tidak dapat dihapus HRD (append-only).

---

## 2. A. Fitur yang TIDAK boleh diakses HRD

| Fitur | API | Alasan |
|---|---|---|
| Ubah pengaturan sistem (threshold, liveness, geofence default, reset uji) | `PUT /api/settings` | Bisa melonggarkan anti-kecurangan |
| Lihat seluruh nilai pengaturan mentah | `GET /api/settings` | **Baru ditutup** — sebelumnya HRD bisa membaca semua setelan |
| Kelola pengguna, ubah peran, reset password | `/api/admin/users` | Bisa membuat akun hantu / menaikkan peran diri sendiri |
| Matriks hak akses peran | `/api/admin/permissions` | Bisa memberikan izin ekstra ke dirinya |
| Reset seluruh data | `/api/admin/reset-data` | Menghapus bukti |
| Registrasi / cabut / remote wipe perangkat kiosk | `POST/DELETE /api/devices`, `/api/kiosk` | Bisa mendaftarkan HP pribadi sebagai kiosk |
| Mengubah / menghapus audit log | — | Audit harus append-only |
| Melihat template wajah (embedding) & secret | — | Data biometrik mentah; HRD hanya melihat metadata/foto |
| Melihat/mengubah konfigurasi server, backup, secret | — | Di luar aplikasi (akses OS) |
| **Panel Anomali & review absensi tertandai** | `/api/dashboard/anomalies`, `/api/attendance/review` | Bisa menyetujui absensi palsu; investigasi khusus Super Admin |
| **Log Scan** (riwayat percobaan scan) | `/api/attendance/scan-attempts` | Bukti upaya kecurangan; hanya Super Admin |
| **Review Duplikat Wajah** | `/api/enrollment/review` | Menentukan wajah kembar; rawan penyalahgunaan |
| **Perangkat Kiosk** (lihat & kelola) | `/api/devices` | HRD bisa memantau/mendaftarkan kiosk untuk absen jarak jauh |
| **Audit Log** | `/api/audit` | Jejak kecurangan; hanya Super Admin yang boleh menelusuri |
| **Kelola enrollment wajah** (daftar semua karyawan, batch, hapus template) | `/api/enrollment`, `/api/enrollment/templates` | Bisa mendaftarkan wajah orang lain ke akun karyawan (titip absen) |

> **Self-enrollment tetap tersedia untuk semua peran** (`enrollment_self`): setiap karyawan/atasan/HRD hanya bisa mendaftarkan **wajahnya sendiri**, dengan persetujuan biometrik.

> Fitur di atas tidak dapat diberikan ke HRD lewat matriks izin (hard-coded `SUPERADMIN_ONLY`), dan API-nya memakai pemeriksaan peran ketat (`requireSuperadmin`).

> Daftar perangkat kiosk **boleh dilihat** HRD (read-only) untuk monitoring.

---

## 3. B. Fitur yang boleh, tetapi TIDAK untuk diri sendiri

Berlaku untuk HRD (dan peran lain). **Super Admin dikecualikan** agar tidak terkunci.

| Aksi | Aturan |
|---|---|
| Menyetujui/menolak izin, cuti, tidak berangkat, koreksi milik sendiri | Hanya Super Admin |
| Override absensi diri sendiri | Hanya Super Admin |
| Memproses review absensi diri sendiri (pending_review) | Hanya Super Admin |
| Review / hapus / nonaktifkan template wajah sendiri | Hanya Super Admin |
| Mengubah data karyawan sendiri (divisi, atasan, jabatan, tanggal masuk, lokasi) | Hanya Super Admin |
| Mengubah status kepegawaian sendiri | Hanya Super Admin |
| Mencabut surat digital milik sendiri | Hanya Super Admin |
| Memproses permintaan data pribadi (privacy) milik sendiri | Hanya Super Admin |
| Membuka kunci scan gagal milik sendiri | Hanya Super Admin |
| Mengajukan pengajuan atas nama orang lain | Hanya HRD/Superadmin, dan hanya untuk koreksi absen |

**Sudah diterapkan di kode:** `server/src/lib/sod.ts`, dipakai di rute izin, absensi, enrollment, karyawan, surat digital, privacy, dan admin.

---

## 4. C. Usulan: butuh persetujuan kedua (maker-checker)

Belum diterapkan — menunggu keputusan. HRD mengusulkan, Super Admin menyetujui.

| Perubahan | Risiko bila tanpa kontrol |
|---|---|
| Tambah/ubah **lokasi & radius geofence** | HRD menambah rumah sendiri sebagai lokasi absen |
| Tambah/ubah **shift & penugasan shift** | Jam masuk diubah agar keterlambatan hilang |
| Tambah **hari libur** | Tanggal alpa diubah menjadi libur |
| Ubah **tanggal masuk (join_date)** | Kuota cuti & masa kerja berubah |
| Ubah **divisi / atasan** karyawan | Mengalihkan alur persetujuan ke kaki tangan |
| **Enrollment wajah karyawan lain** oleh HRD | Wajah kaki tangan dimasukkan ke akun karyawan (titip absen) |
| **Override absensi** untuk orang lain | Absensi fiktif; sebaiknya dibatasi kuota/bulan + persetujuan |
| **Pembuatan karyawan baru** | Karyawan hantu untuk klaim gaji |

Rekomendasi prioritas: **enrollment wajah orang lain** dan **override absensi** lebih dulu, karena keduanya langsung memalsukan kehadiran.

---

## 5. D. Tetap boleh untuk HRD (tugas operasional)

- Melihat & menambah data karyawan (data non-sensitif), divisi, jabatan.
- **Self-enrollment wajah sendiri** dari Beranda/Absen (bukan mendaftarkan orang lain).
- Persetujuan final izin/cuti/tidak berangkat **orang lain**.
- Melihat & mencabut surat digital **orang lain**.
- Laporan, rekap, export.
- Monitor absensi (rekap kehadiran tim).
- Hari libur, shift, lokasi (sampai maker-checker diterapkan).
- Gate / izin hari ini (Security juga).

---

## 6. E. Menu yang tampil per peran

| Menu | Karyawan | Atasan | Security | HRD | Super Admin |
|---|---|---|---|---|---|
| Beranda / Dashboard | ✅ | ✅ | — | ✅ | ✅ |
| Absen Saya | ✅ | ✅ | ✅ | ✅ | ✅ |
| Gate / Izin Hari Ini | — | — | ✅ | ✅ | ✅ |
| Persetujuan Izin | — | ✅ | ✅ | ✅ | ✅ |
| Surat Digital | — | — | — | ✅ | ✅ |
| Karyawan & Divisi | — | ✅ (divisi) | — | ✅ | ✅ |
| Enrollment Wajah (kelola semua karyawan) | — | — | — | ❌ | ✅ |
| Enrollment wajah sendiri | ✅ | ✅ | ✅ | ✅ | ✅ |
| Review Duplikat Wajah | — | — | — | ❌ | ✅ |
| Anomali & Review Absensi | — | — | — | ❌ | ✅ |
| Log Scan | — | — | — | ❌ | ✅ |
| Shift / Lokasi / Libur | — | — | — | ✅ | ✅ |
| Laporan | — | ✅ | — | ✅ | ✅ |
| Perangkat Kiosk | — | — | — | ❌ | ✅ |
| Audit Log | — | — | — | ❌ | ✅ |
| Pengguna & Role | — | — | — | ❌ | ✅ |
| Pengaturan Sistem | — | — | — | ❌ | ✅ |

---

## 7. F. Alur bila HRD butuh izin/absen sendiri

```
HRD mengajukan (Pengajuan Saya)
  → Atasan divisi HRD (L1)
  → Security (L2)
  → Super Admin (L3, final)   ← bukan HRD sendiri
```

Bila HRD lupa check-in/out:
- HRD **tidak dapat** override sendiri.
- HRD mengajukan **Koreksi Absen**; diproses atasan → Security → Super Admin.
- Alternatif: Super Admin mencatat override manual dengan alasan (tercatat di audit).

> Catatan: bila HRD belum punya atasan divisi, pengajuan langsung masuk **Security → Super Admin**. Super Admin otomatis menerima notifikasi “Pengajuan … dari HRD”.

---

## 8. G. Sisa risiko (perlu keputusan lanjutan)

1. **Enrollment wajah oleh HRD** masih bisa memasukkan wajah orang lain ke akun karyawan. Mitigasi: maker-checker + consent + foto bukti enrollment.
2. **Override absensi** masih bisa dilakukan HRD untuk orang lain tanpa persetujuan kedua.
3. **Geofence/shift/hari libur** masih bisa diubah HRD sepihak.
4. **Audit log belum hash chain** — belum tamper-evident (jika DB diakses langsung).
5. **Super Admin = pemegang tertinggi.** Bila orang yang sama merangkap HRD dan Super Admin, pemisahan tugas tidak berlaku. Pastikan dua orang berbeda.

---

## 9. Status implementasi

| Kontrol | Status |
|---|---|
| Tutup `GET /api/settings` untuk HRD | ✅ |
| Larangan self-approval izin/cuti | ✅ |
| Larangan override & review absensi sendiri | ✅ |
| Larangan enrollment/hapus wajah sendiri | ✅ |
| Larangan ubah data & status karyawan sendiri | ✅ |
| Larangan cabut surat digital sendiri | ✅ |
| Larangan proses privacy request sendiri | ✅ |
| Larangan buka kunci scan sendiri | ✅ |
| Larangan atasan mengajukan atas nama orang lain | ✅ |
| Anomali, Log Scan, Review Duplikat, Kiosk, Audit Log → **Super Admin saja** | ✅ |
| Enrollment semua karyawan → **Super Admin saja**; self-enrollment tetap untuk semua | ✅ |
| Fitur di atas tidak dapat diberikan lewat matriks izin (`SUPERADMIN_ONLY`) | ✅ |
| API memakai pemeriksaan peran ketat (`requireSuperadmin`) | ✅ |
| Audit percobaan pelanggaran SoD | ✅ |
| Maker-checker lokasi/shift/libur/enrollment/override | ⏳ menunggu keputusan |
