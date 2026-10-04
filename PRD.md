# Product Requirements Document (PRD)
# Aplikasi Absensi Berbasis Scan Wajah (Face Recognition Attendance)

---

## 1. Title & Document History

| Atribut | Detail |
|---|---|
| **Nama Proyek** | FaceAttend – Aplikasi Absensi Berbasis Scan Wajah |
| **Versi Dokumen** | 1.0 (Draft untuk Review) |
| **Tanggal** | 4 Oktober 2026 |
| **Author** | Senior Product Manager & System Analyst |
| **Status** | Draft – menunggu review stakeholder |
| **Audiens** | UI/UX Engineer, AI/Vision Engineer, Backend Developer, Mobile/Frontend Developer, QA, HRD |

### Riwayat Revisi

| Versi | Tanggal | Author | Perubahan |
|---|---|---|---|
| 0.1 | 4 Okt 2026 | PM/SA | Kerangka awal dokumen |
| 1.0 | 4 Okt 2026 | PM/SA | PRD lengkap untuk review |

### Daftar Istilah

| Istilah | Definisi |
|---|---|
| **Enrollment** | Proses pendaftaran wajah karyawan dan penyimpanan template biometrik |
| **Face Embedding / Template** | Vektor numerik (mis. 512 dimensi) hasil ekstraksi fitur wajah; bukan foto |
| **Liveness Detection** | Verifikasi bahwa wajah yang dipindai adalah manusia asli secara real-time |
| **PAD (Presentation Attack Detection)** | Deteksi serangan presentasi (foto cetak, video layar, topeng) |
| **Geofencing** | Validasi bahwa koordinat GPS berada dalam radius area kerja yang diizinkan |
| **Kios Mode** | Mode perangkat tablet/web tetap di kantor yang dipakai bersama banyak karyawan |
| **1:1 Verification** | Mencocokkan wajah dengan satu identitas yang sudah diketahui (mode mobile) |
| **1:N Identification** | Mencocokkan wajah dengan seluruh database karyawan (mode kios) |
| **FAR / FRR** | False Accept Rate / False Reject Rate |
| **APCER / BPCER** | Attack / Bona fide Presentation Classification Error Rate (metrik PAD) |

---

## 2. Product Overview & Objectives

### 2.1 Latar Belakang Masalah

Metode absensi konvensional (tanda tangan manual, kartu RFID, fingerprint, atau aplikasi berbasis tombol/GPS saja) memiliki sejumlah masalah:

- **Titip absen (buddy punching):** Karyawan menitipkan kartu atau akun kepada rekan, sehingga data kehadiran tidak valid.
- **Manipulasi lokasi:** Aplikasi GPS-only mudah dikelabui dengan *fake GPS*.
- **Proses rekap manual:** HRD menghabiskan waktu berhari-hari merekap data sebelum payroll, rawan salah hitung.
- **Fingerprint kurang higienis dan kurang andal:** Sensor cepat kotor/aus, dan gagal pada jari basah/kasar.
- **Ketergantungan jaringan:** Absensi berbasis cloud gagal total saat internet terputus (umum di lokasi pabrik, proyek, atau cabang daerah).
- **Visibilitas rendah bagi manajer:** Manager tidak punya pandangan real-time terhadap kedisiplinan tim.

### 2.2 Visi Produk

> Menyediakan sistem absensi yang **cepat, tidak dapat dititipkan, tidak butuh kontak fisik, dan tetap berfungsi tanpa internet**, sekaligus mengotomatisasi rekap kehadiran untuk kebutuhan payroll.

### 2.3 Tujuan Bisnis (Objectives)

| ID | Tujuan | Deskripsi |
|---|---|---|
| OBJ-1 | Eliminasi titip absen | Memastikan satu absensi = satu orang asli yang hadir |
| OBJ-2 | Efisiensi HRD | Memangkas waktu rekap kehadiran bulanan secara signifikan |
| OBJ-3 | Absensi cepat & nyaman | Karyawan menyelesaikan absensi dalam hitungan detik, tanpa kontak fisik |
| OBJ-4 | Ketahanan operasional | Sistem tetap mencatat kehadiran saat internet mati |
| OBJ-5 | Kepatuhan data pribadi | Data biometrik dikelola sesuai UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi (UU PDP) |

### 2.4 Metrik Kesuksesan (Success Metrics / KPI)

> Target di bawah adalah **usulan awal** dan wajib divalidasi melalui pilot dengan data nyata sebelum dikunci.

| Kategori | Metrik | Target Awal | Cara Ukur |
|---|---|---|---|
| Akurasi | False Accept Rate (FAR) | ≤ 0,1% | Uji internal + pilot |
| Akurasi | False Reject Rate (FRR) | ≤ 3% | Log scan gagal vs total scan |
| Keamanan | APCER (serangan foto/video lolos) | ≤ 1% pada uji PAD (foto cetak, replay layar HP) | Red-team testing |
| Keamanan | Kasus titip absen terdeteksi | Menurun ≥ 90% dibanding sistem lama | Audit HRD |
| Kecepatan | Waktu total absensi (wajah terdeteksi → hasil) | ≤ 3 detik (p95) | Telemetri aplikasi |
| Adopsi | Persentase karyawan ter-enroll | ≥ 95% dalam 30 hari setelah go-live | Dashboard |
| Adopsi | Persentase absensi via sistem (bukan manual override) | ≥ 97% | Dashboard |
| Operasional | Waktu rekap payroll | Turun ≥ 80% | Perbandingan sebelum/sesudah |
| Keandalan | Keberhasilan sinkronisasi offline | ≥ 99,5% log tersinkron tanpa kehilangan | Log sync |
| Keandalan | Uptime server | ≥ 99,5% per bulan | Monitoring |
| Kepuasan | CSAT karyawan | ≥ 4,2 / 5 | Survei in-app |

### 2.5 Ruang Lingkup

**In Scope (Fase 1 / MVP):**
- Face enrollment, absensi Check-In/Check-Out via mobile dan kios
- Passive liveness detection + active challenge (fallback)
- Geofencing & geotagging (mobile)
- Mode offline kios dengan sinkronisasi otomatis
- Web dashboard Admin/HRD/Manager, manajemen shift, izin/cuti, laporan & export
- Audit log dan pengelolaan consent biometrik

**Out of Scope (Fase 1):**
- Perhitungan gaji (hanya menyediakan data kehadiran siap-payroll)
- Integrasi langsung ke sistem payroll pihak ketiga (masuk Future Enhancements)
- Pengukuran suhu tubuh / thermal scanning
- Pelacakan lokasi berkelanjutan (*continuous tracking*); lokasi hanya diambil saat absen

### 2.6 Asumsi & Batasan

- Perangkat mobile karyawan memiliki kamera depan minimal 5 MP dan Android 8+/iOS 14+.
- Kios menggunakan tablet Android atau browser modern dengan akses kamera; disarankan perangkat dengan RAM ≥ 4 GB.
- Perusahaan menyediakan dasar hukum dan formulir persetujuan (*consent*) pemrosesan data biometrik.
- Satu karyawan dapat memiliki satu atau lebih lokasi kerja yang diizinkan.

---

## 3. User Roles & Personas

### 3.1 Matriks Peran dan Hak Akses

| Fitur | Karyawan | Manager | HRD/Admin | Super Admin (IT) |
|---|:---:|:---:|:---:|:---:|
| Absen Check-In/Out | ✅ | ✅ | ✅ | ✅ |
| Lihat riwayat absensi pribadi | ✅ | ✅ | ✅ | ✅ |
| Ajukan izin/cuti/koreksi absen | ✅ | ✅ | ✅ | ✅ |
| Lihat rekap tim/departemen | ❌ | ✅ (departemennya) | ✅ (semua) | ✅ |
| Setujui izin/cuti | ❌ | ✅ (L1, opsional) | ✅ (final) | ✅ |
| Enrollment & reset wajah karyawan | ❌ | ❌ | ✅ | ✅ |
| Kelola shift & jadwal | ❌ | ❌ | ✅ | ✅ |
| Kelola lokasi & geofence | ❌ | ❌ | ✅ | ✅ |
| Export laporan | ❌ | ✅ (departemennya) | ✅ | ✅ |
| Kelola perangkat kios | ❌ | ❌ | ❌ | ✅ |
| Konfigurasi threshold sistem, audit log | ❌ | ❌ | Lihat saja | ✅ |

### 3.2 Persona

#### Persona 1 — Rina, Karyawan Kantor (Karyawan)
- **Usia/Profil:** 28 tahun, staf marketing, bekerja hybrid.
- **Perangkat:** Smartphone Android kelas menengah.
- **Kebutuhan:** Absen cepat dari kantor atau saat tugas luar; melihat riwayat dan sisa cuti.
- **Pain point:** Antre fingerprint di jam sibuk; takut data wajahnya disalahgunakan.
- **Harapan:** Absen < 5 detik, transparan soal penggunaan data wajah.

#### Persona 2 — Budi, Karyawan Lapangan/Pabrik (Karyawan, via Kios)
- **Usia/Profil:** 35 tahun, operator produksi, shift bergantian.
- **Perangkat:** Tidak selalu membawa HP; memakai kios tablet di pintu masuk.
- **Kebutuhan:** Absen sambil mengenakan seragam/topi/masker kadang-kadang; lokasi sering sinyal buruk.
- **Pain point:** Fingerprint gagal karena tangan kotor/berminyak.
- **Harapan:** Cukup menghadap kamera, tanpa menyentuh apa pun.

#### Persona 3 — Sari, HRD Specialist (HRD/Admin)
- **Usia/Profil:** 32 tahun, mengelola 400 karyawan di 3 lokasi.
- **Kebutuhan:** Enrollment massal karyawan baru, rekap payroll akurat, penanganan kasus anomali.
- **Pain point:** Rekap manual tiap akhir bulan, sengketa data kehadiran.
- **Harapan:** Satu dashboard, laporan siap-payroll dengan satu klik, jejak audit jelas.

#### Persona 4 — Andi, Kepala Departemen (Manager)
- **Usia/Profil:** 40 tahun, memimpin tim 15 orang.
- **Kebutuhan:** Memantau siapa yang hadir/terlambat hari ini, tren kedisiplinan, menyetujui izin tim.
- **Pain point:** Harus menunggu laporan HRD untuk tahu kondisi tim.
- **Harapan:** Notifikasi real-time dan ringkasan mingguan.

#### Persona 5 — Dimas, IT Administrator (Super Admin)
- **Kebutuhan:** Mengelola perangkat kios, memantau kesehatan sistem, mengatur threshold keamanan.
- **Harapan:** Monitoring perangkat jarak jauh, log terstruktur, mudah melakukan update.

---

## 4. User Stories

Prioritas menggunakan skema **MoSCoW** (M = Must, S = Should, C = Could).

### 4.1 Karyawan

| ID | User Story | Prioritas |
|---|---|:---:|
| US-E01 | As a **karyawan**, I want to **melakukan Check-In dengan memindai wajah** so that **kehadiran saya tercatat tanpa kartu atau sentuhan fisik**. | M |
| US-E02 | As a **karyawan**, I want to **melakukan Check-Out dengan memindai wajah** so that **jam pulang dan durasi kerja saya tercatat akurat**. | M |
| US-E03 | As a **karyawan**, I want to **diberi umpan balik jelas saat scan gagal (mis. "terlalu gelap", "lepas masker")** so that **saya tahu cara memperbaikinya tanpa bantuan HRD**. | M |
| US-E04 | As a **karyawan**, I want to **melihat riwayat kehadiran, keterlambatan, dan lembur saya** so that **saya dapat memverifikasi data sebelum payroll**. | M |
| US-E05 | As a **karyawan**, I want to **mengajukan izin, cuti, atau koreksi absen (mis. lupa check-out)** so that **ketidakhadiran saya tercatat sah**. | M |
| US-E06 | As a **karyawan**, I want to **mengetahui bagaimana data wajah saya disimpan dan memberikan persetujuan secara eksplisit** so that **saya yakin privasi saya terlindungi**. | M |
| US-E07 | As a **karyawan**, I want to **absen dari lokasi tugas luar yang sudah ditetapkan** so that **saya tetap dapat absen saat tidak berada di kantor utama**. | S |
| US-E08 | As a **karyawan**, I want to **menerima notifikasi pengingat check-in/check-out** so that **saya tidak lupa absen**. | S |
| US-E09 | As a **karyawan**, I want to **mengajukan permintaan penghapusan/pembaruan data wajah** so that **saya dapat menggunakan hak saya atas data pribadi**. | S |

### 4.2 HRD / Admin

| ID | User Story | Prioritas |
|---|---|:---:|
| US-H01 | As a **HRD**, I want to **mendaftarkan wajah karyawan baru melalui proses enrollment terpandu** so that **karyawan dapat langsung absen sejak hari pertama**. | M |
| US-H02 | As a **HRD**, I want to **melakukan enrollment ulang atau reset wajah karyawan** so that **perubahan penampilan atau kegagalan pengenalan dapat ditangani**. | M |
| US-H03 | As a **HRD**, I want to **membuat dan menetapkan shift (termasuk shift lintas hari/malam) per karyawan atau grup** so that **perhitungan keterlambatan dan lembur akurat**. | M |
| US-H04 | As a **HRD**, I want to **menyetujui atau menolak pengajuan izin, cuti, dan koreksi absen** so that **status kehadiran final tercatat dengan otorisasi yang jelas**. | M |
| US-H05 | As a **HRD**, I want to **mengekspor laporan kehadiran (Excel/PDF/CSV) per periode, departemen, atau karyawan** so that **data siap dipakai untuk payroll**. | M |
| US-H06 | As a **HRD**, I want to **mengatur lokasi kantor dan radius geofence** so that **absensi hanya valid di area yang ditentukan**. | M |
| US-H07 | As a **HRD**, I want to **meninjau log scan beserta skor kecocokan dan skor liveness** so that **saya dapat menginvestigasi anomali atau dugaan kecurangan**. | M |
| US-H08 | As a **HRD**, I want to **menerima peringatan otomatis atas anomali (mis. banyak percobaan gagal, lokasi mencurigakan)** so that **kecurangan dapat ditindak cepat**. | S |
| US-H09 | As a **HRD**, I want to **melakukan enrollment massal dari foto/berkas yang tersedia** so that **onboarding ratusan karyawan tidak memakan waktu lama**. | C |
| US-H10 | As a **HRD**, I want to **melakukan override manual dengan alasan wajib dan jejak audit** so that **kasus darurat (kamera rusak, wajah luka) tetap tertangani**. | M |

### 4.3 Manager / Kepala Departemen

| ID | User Story | Prioritas |
|---|---|:---:|
| US-M01 | As a **manager**, I want to **melihat dashboard kehadiran real-time tim saya** so that **saya tahu siapa yang hadir, terlambat, atau belum absen**. | M |
| US-M02 | As a **manager**, I want to **melihat rekap dan tren kedisiplinan tim (mingguan/bulanan)** so that **saya dapat mengambil tindakan pembinaan**. | M |
| US-M03 | As a **manager**, I want to **menyetujui izin/cuti anggota tim sebagai approver tingkat pertama** so that **proses persetujuan lebih cepat**. | S |
| US-M04 | As a **manager**, I want to **menerima notifikasi saat anggota tim terlambat melebihi ambang tertentu** so that **saya dapat menindaklanjuti segera**. | C |

### 4.4 Super Admin (IT)

| ID | User Story | Prioritas |
|---|---|:---:|
| US-S01 | As a **super admin**, I want to **mendaftarkan dan memantau status perangkat kios (online/offline, versi app, antrean sync)** so that **masalah perangkat cepat terdeteksi**. | M |
| US-S02 | As a **super admin**, I want to **mengatur threshold kecocokan wajah dan liveness** so that **keseimbangan antara keamanan dan kenyamanan dapat disetel**. | M |
| US-S03 | As a **super admin**, I want to **meninjau audit log semua akses data biometrik dan perubahan konfigurasi** so that **kepatuhan dan investigasi insiden dapat dilakukan**. | M |

---

## 5. Functional Requirements

Format ID: **FR-[Modul]-[Nomor]**. Prioritas: **M**ust / **S**hould / **C**ould.

### 5.1 Face Enrollment (FR-ENR)

**Deskripsi:** Proses pengambilan dan penyimpanan template biometrik wajah karyawan, umumnya saat orientasi, dilakukan oleh HRD (assisted) atau mandiri oleh karyawan di bawah pengawasan.

| ID | Requirement | Prioritas |
|---|---|:---:|
| FR-ENR-01 | Sebelum enrollment, sistem **wajib menampilkan notifikasi privasi dan meminta persetujuan eksplisit** karyawan (checkbox + timestamp + versi dokumen consent). Enrollment tidak boleh berlanjut tanpa consent. | M |
| FR-ENR-02 | Enrollment mengambil **minimal 5 frame berkualitas** dari variasi pose (frontal, sedikit menoleh kiri/kanan, sedikit mendongak/menunduk) dan ekspresi netral/tersenyum. | M |
| FR-ENR-03 | Sistem melakukan **quality gate** pada tiap frame: ukuran wajah minimum, ketajaman (blur), pencahayaan, oklusi (masker/kacamata hitam), dan kemiringan kepala. Frame di bawah ambang ditolak dengan pesan instruksi. | M |
| FR-ENR-04 | Liveness detection **wajib aktif selama enrollment** untuk mencegah pendaftaran dengan foto/video. | M |
| FR-ENR-05 | Sistem mengekstrak **face embedding** dari tiap frame valid dan menyimpan sebagai template (rata-rata/multi-template). **Foto mentah tidak disimpan secara default**; hanya satu foto profil (opsional, atas persetujuan) untuk verifikasi visual HRD. | M |
| FR-ENR-06 | **Deteksi duplikasi:** saat enrollment, sistem mencocokkan template baru dengan seluruh database; jika kemiripan melebihi ambang, enrollment ditahan dan ditandai untuk review HRD (mencegah satu orang terdaftar sebagai dua karyawan). | M |
| FR-ENR-07 | Template **dienkripsi** sebelum disimpan (lihat NFR-SEC) dan terikat pada ID karyawan. | M |
| FR-ENR-08 | HRD dapat melakukan **re-enrollment**, menonaktifkan, atau menghapus template karyawan; setiap aksi tercatat di audit log. Template lama dihapus permanen setelah template baru aktif. | M |
| FR-ENR-09 | Sistem menampilkan **indikator kualitas enrollment** (mis. skor 0–100) agar HRD dapat mengulang jika kualitas rendah. | S |
| FR-ENR-10 | Mendukung **enrollment via mobile app karyawan** (self-enrollment dengan token undangan sekali pakai dari HRD) maupun via **dashboard web/kios admin**. | S |
| FR-ENR-11 | Template kios disinkronkan ke perangkat kios secara terenkripsi sesuai hak lokasi karyawan (lihat FR-OFF). | M |

### 5.2 Absensi Check-In / Check-Out (FR-ATT)

| ID | Requirement | Prioritas |
|---|---|:---:|
| FR-ATT-01 | Sistem mendukung dua mode: **(a) Mobile 1:1 verification** (karyawan login, wajah dicocokkan dengan template miliknya) dan **(b) Kios 1:N identification** (wajah dicocokkan ke seluruh template di lokasi tersebut). | M |
| FR-ATT-02 | Alur kamera menggunakan **deteksi wajah real-time**; scan dipicu otomatis saat wajah memenuhi kriteria kualitas (tanpa menekan tombol) pada mode kios. | M |
| FR-ATT-03 | Sistem menentukan **jenis absen (Check-In/Check-Out) secara otomatis** berdasarkan status terakhir dan jadwal shift, dengan opsi pilihan manual jika ambigu (mis. shift lintas hari). | M |
| FR-ATT-04 | Pencocokan wajah menghasilkan **skor kemiripan (cosine similarity)**. Absen diterima bila skor ≥ threshold **dan** liveness lulus. Threshold dapat dikonfigurasi (default ditentukan setelah kalibrasi pilot). | M |
| FR-ATT-05 | **Zona abu-abu:** jika skor berada di antara threshold bawah dan atas, sistem meminta verifikasi tambahan (ulang scan, active liveness, atau PIN) sebelum menolak. | S |
| FR-ATT-06 | Setiap percobaan scan (berhasil maupun gagal) dicatat di **log scan**: waktu, perangkat, lokasi, skor match, skor liveness, hasil, alasan gagal, dan thumbnail bukti (opsional, dengan retensi terbatas). | M |
| FR-ATT-07 | Sistem **mencegah absen ganda** dalam jendela waktu tertentu (mis. 2 menit) dan memvalidasi urutan logis Check-In → Check-Out. | M |
| FR-ATT-08 | Sistem menghitung status otomatis: **Tepat Waktu, Terlambat, Pulang Cepat, Lembur, Alpa** berdasarkan shift dan toleransi yang dikonfigurasi. | M |
| FR-ATT-09 | Layar hasil menampilkan **nama, foto profil, waktu, status** dengan umpan balik visual/suara; ditutup otomatis dalam ≤ 3 detik pada mode kios agar antrean lancar. | M |
| FR-ATT-10 | Pembatasan **percobaan gagal beruntun** (mis. 5 kali): akun/perangkat dikunci sementara dan memicu peringatan ke HRD. | S |
| FR-ATT-11 | **Override manual** oleh HRD (kamera rusak, darurat) mensyaratkan alasan wajib, lampiran opsional, dan ditandai khusus di laporan. | M |
| FR-ATT-12 | Pengajuan **koreksi absen** oleh karyawan (lupa check-out, dll.) melalui alur persetujuan. | M |
| FR-ATT-13 | **Kebijakan masker/aksesori:** sistem mendeteksi oklusi dan memberi instruksi; kebijakan penerimaan (menolak vs. menurunkan akurasi dengan verifikasi tambahan) dapat dikonfigurasi per lokasi. | S |

### 5.3 Liveness Detection & Anti-Spoofing (FR-LIV)

**Deskripsi:** Lapisan keamanan untuk memastikan wajah yang dipindai berasal dari manusia hidup yang hadir secara fisik, bukan foto cetak, video replay di layar, topeng, atau injeksi video virtual.

| ID | Requirement | Prioritas |
|---|---|:---:|
| FR-LIV-01 | **Passive liveness** (default): analisis frame kamera untuk mendeteksi tekstur, pantulan layar/moiré, kedalaman semu, dan artefak cetak, tanpa tindakan tambahan dari pengguna. | M |
| FR-LIV-02 | **Active liveness** (fallback/mode ketat): tantangan acak seperti berkedip, menoleh ke arah tertentu, atau tersenyum; urutan dan jenis tantangan **acak tiap sesi** agar tidak dapat direkam ulang. | M |
| FR-LIV-03 | Sistem harus tahan terhadap serangan: **foto cetak, foto di layar HP, video replay, dan topeng kertas/2D**. Ketahanan terhadap topeng 3D/silikon dan deepfake adalah target bertahap (lihat Future Enhancements). | M |
| FR-LIV-04 | Pada mobile, **deteksi injeksi kamera virtual** (emulator, virtual camera, rooted/jailbroken device) dan tolak absen dari lingkungan tersebut. Gunakan Play Integrity API / App Attest atau setara. | M |
| FR-LIV-05 | Skor liveness disimpan di log dan ambang batasnya dapat dikonfigurasi Super Admin. | M |
| FR-LIV-06 | Liveness dijalankan **pada perangkat (on-device)** agar cepat; hasil dan bukti ringkas dikirim ke server. Server **dapat melakukan verifikasi ulang** (second-opinion) untuk sampel acak atau kasus mencurigakan. | S |
| FR-LIV-07 | Bila liveness gagal, pesan ke pengguna bersifat umum (tidak membocorkan detail deteksi); detail teknis hanya di log HRD/IT. | S |
| FR-LIV-08 | Sistem melakukan **pengujian PAD berkala (red-team)** menggunakan skenario serangan standar; hasil menjadi syarat rilis. | S |

### 5.4 Location Geotagging & Geofencing (FR-GEO)

**Deskripsi:** Berlaku untuk akses via mobile. Kios dianggap terikat pada lokasi fisik perangkat yang terdaftar.

| ID | Requirement | Prioritas |
|---|---|:---:|
| FR-GEO-01 | HRD dapat mendefinisikan **lokasi kerja** (nama, titik pusat koordinat, radius dalam meter) dan menetapkannya ke karyawan/grup/shift. | M |
| FR-GEO-02 | Saat absen via mobile, aplikasi mengambil **koordinat GPS beserta akurasi (meter)** dan memvalidasi bahwa posisi berada dalam radius geofence. | M |
| FR-GEO-03 | Absen **ditolak** bila di luar radius atau akurasi GPS di atas batas toleransi (mis. > 50 m); pesan menjelaskan alasan dan jarak ke area valid. | M |
| FR-GEO-04 | **Deteksi mock location / fake GPS**, developer options pada pengaturan lokasi, serta anomali (lompatan lokasi tidak wajar) dan tandai/tolak absen. | M |
| FR-GEO-05 | Mendukung **titik tugas luar (field assignment)**: HRD/Manager membuat penugasan sementara dengan lokasi dan rentang waktu tertentu. | S |
| FR-GEO-06 | Koordinat dan akurasi **disimpan sebagai bagian log absen** dan dapat ditampilkan pada peta di dashboard. | M |
| FR-GEO-07 | Lokasi **hanya diambil pada saat absen** (bukan pelacakan latar belakang); izin lokasi dijelaskan dengan jelas di aplikasi. | M |
| FR-GEO-08 | Mode kebijakan per lokasi: **Strict** (wajib dalam geofence), **Flexible** (di luar geofence diizinkan tetapi ditandai untuk review). | S |
| FR-GEO-09 | Opsi tambahan validasi lokasi (mis. SSID Wi-Fi kantor/BLE beacon) sebagai sinyal pendukung. | C |

### 5.5 Dashboard & Reporting (FR-DSH)

| ID | Requirement | Prioritas |
|---|---|:---:|
| FR-DSH-01 | **Dashboard real-time** menampilkan jumlah hadir, terlambat, belum absen, izin/cuti, dan alpa hari ini; filter per departemen/lokasi/shift. Pembaruan via WebSocket/SSE atau polling ≤ 30 detik. | M |
| FR-DSH-02 | **Manajemen Shift:** CRUD shift (jam masuk/pulang, toleransi keterlambatan, jam istirahat, shift lintas hari, hari libur), penugasan per karyawan/grup, dan jadwal berulang. | M |
| FR-DSH-03 | **Manajemen karyawan:** data karyawan, departemen, atasan, status aktif, status enrollment, lokasi diizinkan. | M |
| FR-DSH-04 | **Log scan:** daftar seluruh percobaan scan dengan filter (tanggal, karyawan, perangkat, hasil, alasan gagal), tampilan skor match/liveness, dan peta lokasi. | M |
| FR-DSH-05 | **Manajemen izin/cuti/koreksi:** antrean persetujuan dengan alur multi-level (Manager → HRD), komentar, dan riwayat. | M |
| FR-DSH-06 | **Laporan standar:** rekap harian, rekap bulanan per karyawan, keterlambatan, lembur, ketidakhadiran, dan laporan siap-payroll (ringkasan hari kerja efektif, jam kerja, jam lembur). | M |
| FR-DSH-07 | **Export** laporan ke **Excel (.xlsx), PDF, dan CSV**, dengan template kolom yang dapat disesuaikan; export besar diproses asinkron dan dikirim via unduhan/email. | M |
| FR-DSH-08 | **Kontrol akses berbasis peran (RBAC)**: Manager hanya melihat departemennya; HRD melihat seluruh organisasi; Super Admin mengelola konfigurasi. | M |
| FR-DSH-09 | **Panel anomali:** daftar kejadian mencurigakan (liveness gagal berulang, mock location, absen di luar jam, override manual). | S |
| FR-DSH-10 | **Monitoring perangkat kios:** status online/offline, terakhir sinkron, ukuran antrean offline, versi aplikasi, dan kesehatan kamera. | M |
| FR-DSH-11 | **Notifikasi** (push/email/in-app) untuk persetujuan, pengingat absen, dan peringatan anomali. | S |
| FR-DSH-12 | **Audit log** yang tidak dapat diubah (append-only) untuk seluruh aksi sensitif: akses template, enrollment/hapus wajah, override, perubahan konfigurasi, export data. | M |
| FR-DSH-13 | **Kalender hari libur** nasional/perusahaan yang memengaruhi perhitungan status kehadiran. | S |

### 5.6 Offline Mode Support — Kios Mode (FR-OFF)

**Deskripsi:** Kios harus dapat mengenali wajah dan mencatat kehadiran saat internet terputus, lalu menyinkronkan data secara otomatis setelah koneksi pulih.

| ID | Requirement | Prioritas |
|---|---|:---:|
| FR-OFF-01 | Kios menyimpan **cache lokal template wajah** (terenkripsi) karyawan yang berhak di lokasi tersebut, sehingga pencocokan 1:N dapat berjalan **sepenuhnya on-device** tanpa jaringan. | M |
| FR-OFF-02 | Seluruh model deteksi, liveness, dan embedding **berjalan lokal** pada kios (tidak bergantung pada API cloud). | M |
| FR-OFF-03 | Saat offline, tiap absensi disimpan ke **antrean lokal persisten** (mis. SQLite/IndexedDB) berisi: ID karyawan, jenis absen, timestamp, skor match & liveness, ID perangkat, serta bukti ringkas (thumbnail terkompresi, opsional). | M |
| FR-OFF-04 | **Sinkronisasi otomatis** (background task/worker) berjalan berkala dan saat koneksi kembali. Menggunakan **retry dengan exponential backoff** dan **idempotency key** unik per log agar tidak terjadi duplikasi. | M |
| FR-OFF-05 | Server **memvalidasi ulang** log yang masuk (urutan waktu, keanggotaan shift, duplikasi, status karyawan aktif) dan memutuskan status final; konflik dicatat untuk review. | M |
| FR-OFF-06 | **Integritas waktu:** kios mencatat waktu perangkat beserta *monotonic clock*/offset terakhir terhadap server; saat sync, server mendeteksi manipulasi jam perangkat dan menandai log yang mencurigakan. | M |
| FR-OFF-07 | **Sinkronisasi template (down-sync):** perubahan karyawan (baru, nonaktif, re-enroll, resign) diunduh berkala secara delta; karyawan nonaktif harus segera hilang dari cache saat perangkat online. | M |
| FR-OFF-08 | Indikator **status koneksi dan jumlah log tertunda** terlihat jelas di layar kios (untuk operator) dan dashboard. | M |
| FR-OFF-09 | **Batas penyimpanan & retensi offline:** kios mampu menampung minimal 7 hari data offline; bila mendekati penuh, tampilkan peringatan; **tidak boleh ada log yang dihapus sebelum berhasil tersinkron**. | M |
| FR-OFF-10 | Data lokal (template & antrean) **dienkripsi at-rest** dengan kunci yang terikat perangkat (Android Keystore/secure storage); perangkat hilang dapat di-*remote wipe*. | M |
| FR-OFF-11 | Kios dapat melakukan **pengenalan sebagai mode "pending verification"** bila ingin pengecekan server tambahan setelah online (opsional per kebijakan). | C |
| FR-OFF-12 | Pada **mobile**, absen offline bersifat opsional; jika diaktifkan, geofence divalidasi lokal dan log ditandai "offline" hingga tersinkron. | C |

### 5.7 Manajemen Izin & Cuti (FR-LVE)

| ID | Requirement | Prioritas |
|---|---|:---:|
| FR-LVE-01 | Karyawan mengajukan izin/cuti/sakit (tanggal, jenis, alasan, lampiran). | M |
| FR-LVE-02 | Alur persetujuan multi-level yang dapat dikonfigurasi; status: Menunggu, Disetujui, Ditolak, Dibatalkan. | M |
| FR-LVE-03 | Izin yang disetujui otomatis memperbarui status kehadiran harian (bukan alpa). | M |
| FR-LVE-04 | Saldo cuti dasar (kuota tahunan, pemakaian, sisa). | S |

---

## 6. Non-Functional Requirements

### 6.1 Performa & Kecepatan

| ID | Requirement | Target |
|---|---|---|
| NFR-PERF-01 | Deteksi wajah pada kamera (per frame) | ≤ 100 ms pada tablet/ponsel kelas menengah |
| NFR-PERF-02 | Waktu **total absensi** (wajah valid terdeteksi → hasil ditampilkan) pada mode kios | ≤ 2 detik (p50), ≤ 3 detik (p95) |
| NFR-PERF-03 | Pencocokan 1:N pada kios dengan hingga 1.000 template | ≤ 300 ms (on-device) |
| NFR-PERF-04 | Pencocokan server (jika dipakai) untuk 10.000 template | ≤ 500 ms (dengan indeks vektor) |
| NFR-PERF-05 | Waktu respons API (non-AI) | ≤ 300 ms (p95) |
| NFR-PERF-06 | Waktu muat dashboard | ≤ 2 detik (p95) pada koneksi normal |
| NFR-PERF-07 | Kapasitas | Minimal 5.000 karyawan, 100 kios, dan 50 absen/detik puncak pada MVP; arsitektur dapat diskalakan horizontal |
| NFR-PERF-08 | Konsumsi baterai mobile | Tidak ada proses latar belakang berat; kamera & model aktif hanya saat layar absen terbuka |

### 6.2 Akurasi & Kondisi Lingkungan

| ID | Requirement |
|---|---|
| NFR-ACC-01 | Target FAR ≤ 0,1% dan FRR ≤ 3% pada kondisi pencahayaan normal (≥ 150 lux), divalidasi pada dataset pilot yang mewakili demografi karyawan. |
| NFR-ACC-02 | Sistem harus **tetap berfungsi pada rentang pencahayaan 50–10.000 lux** (dalam ruangan hingga area teduh luar ruangan) dengan penurunan akurasi terukur dan terdokumentasi. |
| NFR-ACC-03 | Penanganan **backlight/silau**: peringatan ke pengguna dan opsi kompensasi eksposur otomatis. |
| NFR-ACC-04 | Toleransi variasi pose (yaw/pitch ±25°), kacamata bening, perubahan gaya rambut/jenggot, dan penuaan wajah (re-enrollment berkala disarankan). |
| NFR-ACC-05 | **Fairness:** performa tidak boleh menyimpang bermakna antar kelompok (gender, usia, warna kulit, atribut seperti hijab); lakukan evaluasi bias sebelum rilis dan pemantauan berkala. |
| NFR-ACC-06 | Resolusi kamera minimum 720p; jarak scan optimal 0,3–1,2 m. |

### 6.3 Keamanan & Privasi Data Biometrik

| ID | Requirement |
|---|---|
| NFR-SEC-01 | **Template wajah dienkripsi at-rest** (AES-256) dengan manajemen kunci terpisah (KMS/HSM atau secret manager); kunci tidak disimpan bersama data. |
| NFR-SEC-02 | **Enkripsi in-transit** menggunakan TLS 1.2+ (disarankan 1.3); pertimbangkan *certificate pinning* pada aplikasi mobile/kios. |
| NFR-SEC-03 | **Data minimization:** yang disimpan adalah *embedding*, bukan foto mentah. Foto bukti scan memiliki masa retensi singkat yang dapat dikonfigurasi (mis. 30–90 hari) dan dihapus otomatis. |
| NFR-SEC-04 | Template tidak boleh dapat direkonstruksi menjadi wajah; embedding tidak diekspos melalui API publik atau export laporan. |
| NFR-SEC-05 | **Kepatuhan UU PDP (UU No. 27/2022):** data biometrik diperlakukan sebagai data pribadi yang bersifat spesifik; wajib ada dasar pemrosesan yang sah (persetujuan eksplisit), tujuan yang jelas, hak subjek data (akses, koreksi, penghapusan), dan prosedur notifikasi insiden. **Rekomendasi: libatkan konsultan hukum/DPO untuk meninjau consent dan kebijakan retensi sebelum go-live; lakukan DPIA (Data Protection Impact Assessment).** |
| NFR-SEC-06 | **Retensi & penghapusan:** template karyawan yang resign dihapus dalam periode yang ditetapkan kebijakan (default usulan: ≤ 30 hari setelah nonaktif), kecuali ada kewajiban hukum lain. |
| NFR-SEC-07 | **RBAC + prinsip least privilege**; akses ke modul enrollment/template dibatasi dan dilindungi MFA untuk HRD/Admin. |
| NFR-SEC-08 | **Autentikasi:** JWT berumur pendek + refresh token; perangkat kios memakai kredensial perangkat (device token) yang dapat dicabut. |
| NFR-SEC-09 | **Audit trail** tak dapat diubah untuk akses & perubahan data biometrik, retensi minimal 1 tahun. |
| NFR-SEC-10 | Perlindungan aplikasi mobile: deteksi root/jailbreak, integritas aplikasi (Play Integrity/App Attest), obfuscation, dan larangan screenshot pada layar sensitif. |
| NFR-SEC-11 | Perlindungan API: rate limiting, validasi input, proteksi OWASP Top 10, dan pengujian penetrasi sebelum go-live. |
| NFR-SEC-12 | **Perlindungan terhadap replay API:** setiap permintaan absen memuat nonce/timestamp bertanda tangan sehingga request yang disadap tidak dapat diputar ulang. |
| NFR-SEC-13 | Backup terenkripsi, uji pemulihan (restore test) berkala; RPO ≤ 24 jam dan RTO ≤ 4 jam. |

### 6.4 Ketersediaan & Keandalan

| ID | Requirement |
|---|---|
| NFR-REL-01 | Uptime layanan backend ≥ 99,5% per bulan (di luar maintenance terjadwal). |
| NFR-REL-02 | Kios tetap beroperasi penuh tanpa internet (lihat 5.6); tidak ada kehilangan data absensi saat mati listrik mendadak (penulisan antrean bersifat transaksional/durable). |
| NFR-REL-03 | Sinkronisasi bersifat **idempoten** dan *eventually consistent*. |
| NFR-REL-04 | Graceful degradation: bila model liveness gagal dimuat, kios masuk ke status error yang jelas dan tidak menerima absen tanpa liveness. |

### 6.5 Usability & Aksesibilitas

| ID | Requirement |
|---|---|
| NFR-UX-01 | Antarmuka Bahasa Indonesia (default) dan Inggris; teks mudah dipahami karyawan non-teknis. |
| NFR-UX-02 | Panduan visual (oval wajah, indikator warna, suara) untuk memposisikan wajah; umpan balik spesifik atas penyebab gagal. |
| NFR-UX-03 | Kontras tinggi dan ukuran font memadai pada kios; layar dapat dibaca dari jarak ±1 m. |
| NFR-UX-04 | Alternatif absen bagi karyawan yang tidak dapat memakai pengenalan wajah (mis. kondisi medis) melalui jalur override yang terkontrol HRD, bukan dengan menurunkan standar keamanan umum. |
| NFR-UX-05 | Dashboard web responsif (desktop & tablet); mengikuti WCAG 2.1 AA sebagai target. |

### 6.6 Kompatibilitas & Maintainability

| ID | Requirement |
|---|---|
| NFR-CMP-01 | Mobile: Android 8.0+ dan iOS 14+. Kios: tablet Android 9+ atau browser Chromium modern (PWA). Dashboard: Chrome, Edge, Firefox, Safari versi terbaru. |
| NFR-CMP-02 | Model AI **versioned**; migrasi versi model memerlukan strategi re-embedding atau re-enrollment dan harus terdokumentasi. |
| NFR-CMP-03 | Observability: logging terstruktur, metrik (latensi, FAR/FRR proxy, tingkat gagal liveness), tracing, dan alerting. |
| NFR-CMP-04 | Cakupan pengujian otomatis minimal 70% untuk logika bisnis backend; pipeline CI/CD dengan staging environment. |
| NFR-CMP-05 | **Zona waktu:** mendukung WIB/WITA/WIT; timestamp disimpan UTC dan ditampilkan sesuai zona lokasi. |

---

## 7. User Flows

### 7.1 Flow A — Face Enrollment (HRD-Assisted)

1. HRD membuat data karyawan baru di dashboard (status enrollment: *Belum Terdaftar*).
2. HRD membuka halaman enrollment (kios admin/tablet) atau mengirim **tautan/token undangan sekali pakai** ke aplikasi karyawan.
3. Sistem menampilkan **pemberitahuan privasi & form consent**; karyawan menyetujui (timestamp + versi dokumen dicatat). *Jika menolak → proses berhenti, HRD diberi tahu agar menyediakan alternatif sesuai kebijakan perusahaan.*
4. Kamera aktif; sistem memandu pose (lurus, kiri, kanan, atas, bawah) dengan indikator oval.
5. Untuk tiap frame: *quality gate* (blur, cahaya, oklusi, ukuran) + **liveness check**. Frame gagal diulang dengan instruksi spesifik.
6. Setelah ≥ 5 frame valid terkumpul, sistem mengekstrak embedding dan menghitung skor kualitas.
7. **Cek duplikasi** terhadap seluruh template; jika mirip dengan karyawan lain → tahan & tandai untuk review HRD.
8. Template dienkripsi dan disimpan; status karyawan menjadi *Terdaftar*.
9. Template dijadwalkan untuk **di-push ke kios** lokasi karyawan (delta sync).
10. Sistem menampilkan konfirmasi dan mencatat **audit log** enrollment.

### 7.2 Flow B — Absensi via Kios (Online, 1:N)

1. Karyawan berdiri di depan kios; kamera berjalan **terus-menerus** dalam mode siaga.
2. Sistem mendeteksi wajah; memeriksa kualitas (ukuran, kemiringan, cahaya). Jika kurang → tampilkan petunjuk ("Mendekat", "Hadap lurus").
3. Wajah memenuhi kriteria → **passive liveness** dijalankan.
4. *Jika liveness meragukan* → **active challenge** acak (mis. "Berkedip" atau "Tengok kanan"). *Jika gagal → tolak, catat log, tampilkan pesan umum.*
5. Sistem mengekstrak embedding dan melakukan **pencocokan 1:N**.
6. *Jika skor ≥ threshold* → identitas ditetapkan. *Jika berada di zona abu-abu* → minta scan ulang/verifikasi tambahan. *Jika < threshold* → "Wajah tidak dikenali", catat log.
7. Sistem menentukan **Check-In atau Check-Out** berdasarkan status terakhir + shift, dan memvalidasi anti-duplikat.
8. Kios mengirim permintaan absen (karyawan, jenis, timestamp, skor, device ID, idempotency key) ke server; server memvalidasi dan menghitung status (Tepat Waktu/Terlambat/dst.).
9. Layar menampilkan **nama, foto profil, jam, status** + suara/indikator hijau selama ≤ 3 detik.
10. Data tersimpan di database; dashboard real-time dan notifikasi (jika ada) diperbarui.

### 7.3 Flow C — Absensi via Mobile (1:1 + Geofence)

1. Karyawan login (SSO/kredensial + biometrik perangkat opsional) dan membuka layar **Absen**.
2. Aplikasi memeriksa **integritas perangkat** (root/emulator/virtual camera) dan **izin kamera & lokasi**.
3. Aplikasi mengambil **koordinat GPS + akurasi**; validasi **mock location**.
4. Validasi **geofence**: jika di luar radius → tampilkan jarak ke area valid, absen diblokir (atau ditandai sesuai kebijakan *Flexible*).
5. Kamera depan aktif → liveness (passive, lalu active bila perlu).
6. **Verifikasi 1:1:** embedding dibandingkan dengan template milik karyawan yang login.
7. Jika lolos → permintaan absen dikirim ke server dengan payload bertanda tangan (nonce + timestamp + token perangkat).
8. Server memvalidasi ulang (token, geofence, anti-duplikat, aturan shift) dan menyimpan record.
9. Aplikasi menampilkan bukti absen (waktu, lokasi, status) dan memperbarui riwayat.

### 7.4 Flow D — Absensi Kios Mode Offline & Sinkronisasi

1. Kios mendeteksi **jaringan terputus**; indikator "Mode Offline" muncul di layar operator.
2. Karyawan melakukan scan seperti Flow B; deteksi, liveness, dan pencocokan 1:N berjalan **lokal** terhadap cache template terenkripsi.
3. Hasil absen ditulis ke **antrean lokal persisten** dengan `idempotency_key`, timestamp perangkat, monotonic offset, skor, dan bukti ringkas; layar menampilkan hasil seperti biasa (dengan penanda "tersimpan offline").
4. Worker latar belakang memeriksa konektivitas secara berkala (backoff).
5. Saat jaringan pulih: worker mengirim log **berurutan dalam batch** ke endpoint sinkronisasi.
6. Server memvalidasi tiap log (duplikat via idempotency key, jam wajar, karyawan aktif, shift), menetapkan status final, dan menandai anomali (mis. jam perangkat menyimpang).
7. Server membalas daftar log yang **berhasil/ditolak**; kios menghapus log tersinkron dari antrean (yang gagal tetap di antrean + dilaporkan).
8. Kios melakukan **down-sync delta template** (karyawan baru/nonaktif/re-enroll).
9. Dashboard menampilkan data baru, dan penanda perangkat berubah ke *Online – Tersinkron*.

### 7.5 Flow E — Pengajuan & Persetujuan Izin/Koreksi

1. Karyawan mengajukan izin/cuti/koreksi (tanggal, jenis, alasan, lampiran) via aplikasi.
2. Notifikasi dikirim ke Manager (approver L1).
3. Manager menyetujui/menolak (dengan komentar) → bila disetujui, diteruskan ke HRD (final).
4. HRD memberi keputusan akhir; sistem memperbarui status kehadiran dan saldo cuti.
5. Karyawan menerima notifikasi hasil; data otomatis terefleksi di laporan.

### 7.6 Flow F — Penarikan Laporan Payroll

1. HRD membuka menu **Laporan → Siap Payroll**, memilih periode, departemen/lokasi, dan format (xlsx/pdf/csv).
2. Sistem memvalidasi **data belum final** (mis. koreksi/izin yang masih menunggu) dan menampilkan peringatan.
3. Laporan dibuat secara asinkron; HRD mengunduh atau menerima email.
4. Aksi export tercatat di audit log.

---

## 8. Tech Stack Recommendations

> Rekomendasi bersifat awal dan perlu divalidasi lewat *proof of concept* (PoC) dan benchmark pada perangkat target sebelum dikunci.

### 8.1 Gambaran Arsitektur

```
┌─────────────────────┐   ┌──────────────────────────┐
│ Mobile App          │   │ Kiosk App (Android/PWA)  │
│ - Face detect/embed │   │ - Face detect/liveness/  │
│ - Liveness (on-dev) │   │   embed (on-device)      │
│ - GPS + integrity   │   │ - Local template cache   │
└─────────┬───────────┘   │ - Offline queue + sync   │
          │ HTTPS/TLS     └───────────┬──────────────┘
          │                           │ HTTPS/TLS
          ▼                           ▼
   ┌────────────────────────────────────────────┐
   │ API Gateway / Reverse Proxy (Nginx)        │
   └────────────────────┬───────────────────────┘
                        ▼
   ┌────────────────────────────────────────────┐
   │ Backend API (Laravel / NestJS)             │
   │ Auth · Attendance · Shift · Leave · Report │
   │ Sync Service · Audit · Notification        │
   └───────┬─────────────┬──────────────┬───────┘
           ▼             ▼              ▼
   ┌────────────┐ ┌────────────┐ ┌───────────────┐
   │ PostgreSQL │ │ Redis      │ │ Object Storage│
   │ (+pgvector)│ │ Queue/Cache│ │ (S3/MinIO)    │
   └────────────┘ └─────┬──────┘ └───────────────┘
                        ▼
              ┌──────────────────────┐
              │ Worker (Queue/Cron)  │
              │ Export · Notif · Sync│
              │ Re-verify Liveness   │
              └──────────────────────┘
   ┌────────────────────────────────────────────┐
   │ AI Service (Python/FastAPI, opsional)      │
   │ Server-side re-verification, batch dedupe  │
   └────────────────────────────────────────────┘
```

### 8.2 Rekomendasi Per Lapisan

| Lapisan | Rekomendasi Utama | Alternatif | Catatan |
|---|---|---|---|
| **Mobile App** | **Flutter** (1 codebase Android/iOS) | React Native; Kotlin/Swift native | Native lebih unggul untuk akses kamera & ML performa tinggi; Flutter cukup baik dengan plugin ONNX/TFLite |
| **Kios App** | **Android native (Kotlin)** pada tablet kios (mode kiosk/lock-task) | Flutter; PWA (WebAssembly/ONNX Web) | Android native paling stabil untuk offline, kamera, dan enkripsi Keystore; PWA lebih mudah deploy tetapi performa/offline lebih terbatas |
| **Dashboard Web** | **React/Next.js** atau **Vue/Nuxt** + Tailwind + library chart | Laravel Blade/Livewire/Inertia | Pilih sesuai keahlian tim |
| **Backend API** | **Laravel (PHP 8.3)** *atau* **Node.js (NestJS + TypeScript)** | — | Laravel: ekosistem matang untuk CRUD, queue, scheduler, laporan. NestJS: lebih cocok bila tim JS/TS dan butuh real-time (WebSocket) intensif |
| **Database Utama** | **PostgreSQL 15+** | MySQL 8 | PostgreSQL unggul untuk JSONB, konkurensi, dan ekstensi **pgvector** |
| **Pencarian Vektor** | **pgvector** (cukup hingga puluhan ribu template) | Qdrant/Milvus (skala besar) | Untuk < 10.000 template, brute-force cosine sudah cepat |
| **Cache/Queue** | **Redis** (Laravel Queue/BullMQ) | RabbitMQ | Untuk job export, notifikasi, sinkronisasi |
| **Object Storage** | **S3-compatible (AWS S3/MinIO)** | Storage lokal terenkripsi | Thumbnail bukti scan, lampiran izin, file export |
| **Penyimpanan Lokal Kios** | **SQLite (Room/SQLCipher)** terenkripsi | IndexedDB (untuk PWA) | Antrean offline & cache template |
| **Real-time** | WebSocket/SSE (Laravel Reverb / Socket.IO) | Polling | Untuk dashboard live |
| **Notifikasi** | Firebase Cloud Messaging + email (SMTP/SES) | WhatsApp API (opsional) | — |
| **Infrastruktur** | **Docker + Docker Compose/Kubernetes**, Nginx, CI/CD (GitHub Actions/GitLab CI) | — | Pertimbangkan **residensi data di Indonesia** (region lokal/on-prem) terkait kepatuhan |
| **Monitoring** | Prometheus + Grafana, Sentry, ELK/Loki | Cloud-native monitoring | — |
| **Keamanan Kunci** | Cloud KMS / HashiCorp Vault | Secret manager cloud | Kunci enkripsi template |

### 8.3 Rekomendasi Model Face Recognition & Liveness (Ringan, On-Device)

| Komponen | Rekomendasi | Alasan | Alternatif |
|---|---|---|---|
| **Face Detection** | **SCRFD (InsightFace)** atau **BlazeFace/MediaPipe Face Detector** | Cepat, akurat, ramah perangkat mobile/edge | RetinaFace-MobileNet, YuNet (OpenCV) |
| **Landmark & Pose** | **MediaPipe Face Landmarker (478 titik)** atau 5-point landmarks SCRFD | Untuk alignment, estimasi pose, dan active liveness (kedip/menoleh) | Dlib 68 titik (lebih berat) |
| **Face Embedding** | **ArcFace dengan backbone ringan** — **MobileFaceNet** (≈ 4 MB, embedding 128/512-d) atau **InsightFace "buffalo_s"** | Akurasi tinggi dengan ukuran kecil; cocok on-device | Model buffalo_l/R50 untuk server (lebih akurat, lebih berat); **EdgeFace**, **AdaFace**; FaceNet (lebih tua) |
| **Passive Liveness (PAD)** | **MiniFASNet (Silent-Face-Anti-Spoofing)** — ringan, berbasis tekstur & skala ganda | Cocok perangkat terbatas, tanpa interaksi pengguna | CDCN/DeepPixBiS, model PAD komersial |
| **Active Liveness** | Berbasis landmark: **eye-aspect-ratio** (kedip), **head pose** (menoleh), tantangan acak | Pelengkap passive; murah secara komputasi | — |
| **Runtime Inference** | **ONNX Runtime** (mobile & server) / **TensorFlow Lite** (dengan delegate GPU/NNAPI/XNNPACK) | Portabel lintas platform, dukungan quantization INT8 | NCNN, CoreML (iOS) |
| **Server AI (opsional)** | **Python + FastAPI + ONNX Runtime/PyTorch** | Re-verifikasi sampling, deduplikasi enrollment | — |

**Catatan teknis penting:**
- **Pencocokan:** gunakan *cosine similarity* pada embedding ter-normalisasi L2. **Jangan menetapkan threshold dari angka literatur**; kalibrasikan threshold (mis. pada FAR target 0,1%) menggunakan data pilot perusahaan sendiri.
- **Quantization INT8** dapat mempercepat inferensi pada kios/mobile, namun uji dampaknya terhadap akurasi.
- **Pilot benchmark** wajib pada perangkat target (kelas menengah) untuk memvalidasi target latensi pada NFR-PERF.
- **Lisensi model:** periksa lisensi bobot model dan dataset pelatihan (beberapa model/weights InsightFace dibatasi untuk penggunaan non-komersial). Untuk penggunaan komersial, pastikan lisensi sesuai atau pertimbangkan model berlisensi komersial/permisif atau vendor SDK (mis. SDK komersial FRVT-ranked).
- **Strategi migrasi model:** simpan `model_version` bersama setiap template untuk mendukung re-embedding di masa depan.
- **Keamanan enkripsi template:** pertimbangkan *template protection* (mis. enkripsi per-record dengan data key + master key di KMS).

### 8.4 Skema Data Inti (Ringkas)

| Tabel | Kolom Kunci |
|---|---|
| `employees` | id, nip, nama, departemen_id, manager_id, status, enrollment_status, created_at |
| `face_templates` | id, employee_id, embedding_encrypted, model_version, quality_score, consent_id, is_active, created_at |
| `consents` | id, employee_id, versi_dokumen, disetujui_pada, ip/perangkat, dicabut_pada |
| `locations` | id, nama, lat, lng, radius_m, policy (strict/flexible) |
| `shifts` | id, nama, jam_masuk, jam_pulang, toleransi_menit, lintas_hari |
| `shift_assignments` | id, employee_id/group_id, shift_id, berlaku_dari, berlaku_sampai |
| `devices` | id, tipe (kiosk/mobile), lokasi_id, status, last_sync_at, app_version |
| `attendance_logs` | id, employee_id, tipe (in/out), waktu_event, waktu_server, device_id, lat, lng, gps_accuracy, match_score, liveness_score, status, sumber (online/offline/override), idempotency_key |
| `scan_attempts` | id, device_id, employee_id (nullable), hasil, alasan_gagal, match_score, liveness_score, waktu, bukti_ref |
| `leave_requests` | id, employee_id, jenis, tgl_mulai, tgl_selesai, status, approver_chain |
| `audit_logs` | id, aktor, aksi, objek, detail, ip, waktu (append-only) |

---

## 9. Rencana Rilis (Roadmap Ringkas) & Acceptance

### 9.1 Fase Pengembangan yang Disarankan

| Fase | Fokus | Output Utama |
|---|---|---|
| **Fase 0 – Discovery & PoC** (2–4 minggu) | Benchmark model (detector, embedding, PAD) pada perangkat target; kalibrasi awal; review hukum UU PDP | Laporan PoC, pilihan model final, DPIA |
| **Fase 1 – MVP** (±3 bulan) | Enrollment, absensi kios online/offline, mobile + geofence, liveness, dashboard dasar, shift, laporan export | Rilis pilot 1 lokasi |
| **Fase 2 – Pilot & Hardening** (4–6 minggu) | Kalibrasi threshold, uji PAD red-team, uji beban, perbaikan UX, bias evaluation | Laporan pilot, go/no-go |
| **Fase 3 – Rollout** | Peluncuran bertahap ke seluruh lokasi, pelatihan HRD/Manager | Go-live |

### 9.2 Kriteria Penerimaan (Definition of Done) Tingkat Produk

- Seluruh requirement berprioritas **Must** lulus UAT.
- Target FAR/FRR/APCER tercapai pada pilot (atau deviasi disetujui stakeholder).
- Uji **offline → sync** lulus pada skenario: putus jaringan 24 jam, mati listrik saat antrean berisi, jam perangkat dimanipulasi.
- Pen-test selesai tanpa temuan *critical/high* terbuka.
- Dokumen consent, kebijakan retensi, dan prosedur penghapusan data disetujui (legal/HRD).
- Dokumentasi API, panduan pengguna, dan runbook operasional tersedia.

---

## 10. Risiko & Mitigasi

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Penolakan karyawan/isu privasi biometrik | Adopsi rendah, risiko hukum | Consent eksplisit, edukasi transparan, data minimization, DPIA, hak hapus data |
| Bias akurasi antar kelompok demografis | Ketidakadilan, FRR tinggi pada kelompok tertentu | Evaluasi bias pra-rilis, dataset pilot representatif, monitoring FRR per segmen |
| Serangan spoofing canggih (deepfake, topeng 3D) | Kebocoran integritas absensi | Passive + active liveness, deteksi kamera virtual, re-verifikasi server, roadmap sensor depth/IR |
| Pencahayaan buruk di area kios | FRR tinggi | Panduan penempatan kios, pencahayaan tambahan/IR, kompensasi eksposur |
| Perangkat kios terlalu lemah | Latensi tinggi | Spesifikasi minimum perangkat, benchmark PoC, quantization |
| Manipulasi jam perangkat saat offline | Data waktu tidak valid | Monotonic clock, deteksi anomali di server, tanda "needs review" |
| Kebocoran template biometrik | Dampak hukum & reputasi tinggi | Enkripsi, KMS, RBAC+MFA, audit log, pentest, rencana respons insiden |
| Lisensi model AI tidak sesuai penggunaan komersial | Risiko hukum | Verifikasi lisensi sejak PoC; siapkan alternatif/SDK komersial |
| Perubahan penampilan karyawan (penuaan, operasi, dll.) | FRR meningkat | Re-enrollment mudah, adaptasi template berkala dengan persetujuan |

---

## 11. Future Enhancements

| Kategori | Peningkatan | Deskripsi |
|---|---|---|
| **Keamanan Lanjutan** | Hardware liveness (IR/Depth camera) | Dukungan sensor 3D/IR (mis. kamera depth) untuk ketahanan terhadap topeng 3D & deepfake |
| | Deteksi deepfake/injection attack lanjutan | Model deteksi sintesis media dan attestation kamera tingkat perangkat |
| | Multi-factor opsional | Kombinasi wajah + PIN/QR dinamis untuk area berisiko tinggi |
| **Fitur Absensi** | Absensi berbasis jadwal fleksibel (flexi-time) & WFH terverifikasi | Aturan jam kerja fleksibel dan kebijakan WFH dengan verifikasi acak |
| | Pengenalan dengan masker/helm (adaptive) | Peningkatan model untuk kondisi APD industri |
| | Walk-through / *frictionless* recognition | Pengenalan sambil berjalan di gerbang, tanpa berhenti |
| | Mode kunjungan tamu & kontraktor | Registrasi wajah sementara dengan masa berlaku otomatis |
| **Integrasi** | Integrasi payroll & HRIS (API/Webhook) | Konektor ke sistem payroll/HRIS populer; sinkronisasi organisasi |
| | SSO enterprise (Azure AD/Google Workspace/LDAP) | Login terpusat |
| | Integrasi kontrol akses pintu (door lock/turnstile) | Wajah sekaligus membuka akses fisik |
| | WhatsApp/Telegram bot | Notifikasi & pengajuan izin ringan |
| **Analitik & AI** | Analitik prediktif kedisiplinan & pola absensi | Deteksi tren keterlambatan/kelelahan, anomali kecurangan berbasis ML |
| | Dashboard eksekutif multi-cabang | Perbandingan kinerja kehadiran lintas lokasi |
| | Adaptive threshold per individu/lingkungan | Penyesuaian otomatis dengan tetap menjaga FAR |
| **Platform** | Dukungan multi-tenant / SaaS | Satu platform untuk banyak perusahaan |
| | Wearable/Smartwatch companion | Notifikasi & pengingat absen |
| | Federated learning / on-device personalisasi | Peningkatan model tanpa memindahkan data biometrik mentah |
| **Kepatuhan** | Self-service privacy portal | Karyawan mengelola consent, mengunduh/menghapus data sendiri |
| | Sertifikasi (ISO 27001, ISO/IEC 30107-3 PAD testing) | Validasi keamanan oleh pihak ketiga |

---

## 12. Lampiran

### 12.1 Pertanyaan Terbuka (Open Questions) untuk Stakeholder

1. Berapa **jumlah karyawan, lokasi, dan kios** pada fase awal dan 12 bulan ke depan?
2. Apakah kebijakan perusahaan **mewajibkan** biometrik, dan apa **alternatif** bagi karyawan yang menolak/tidak dapat memakai wajah?
3. Apakah **hosting wajib on-premise atau di wilayah Indonesia**?
4. Apakah ada **sistem payroll/HRIS existing** yang perlu diintegrasikan sejak MVP?
5. Bagaimana kebijakan **masker, hijab, kacamata, helm/APD** di area kerja?
6. Siapa **DPO/penanggung jawab data pribadi** dan berapa periode retensi yang disetujui legal?
7. Apakah kios akan memakai **perangkat yang sudah ada** atau pengadaan baru (spesifikasi minimum)?
8. Level approval cuti: **berapa tingkat** dan adakah aturan khusus per departemen?

### 12.2 Ringkasan Traceability (Fitur → Tujuan Bisnis)

| Modul | OBJ-1 | OBJ-2 | OBJ-3 | OBJ-4 | OBJ-5 |
|---|:---:|:---:|:---:|:---:|:---:|
| Face Enrollment | ✅ | | | | ✅ |
| Liveness & Anti-Spoofing | ✅ | | | | |
| Geofencing & Geotagging | ✅ | | | | |
| Absensi Check-In/Out | ✅ | | ✅ | | |
| Dashboard & Reporting | | ✅ | | | ✅ |
| Offline Mode (Kios) | | | ✅ | ✅ | |
| Izin/Cuti | | ✅ | | | |
| Audit Log & Consent | | | | | ✅ |

---

*— Akhir Dokumen —*
