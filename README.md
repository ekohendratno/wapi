# w@pi — WhatsApp API Gateway

Open-source WhatsApp API gateway untuk otomasi, notifikasi, dan alur kerja customer service / sekolah. Dibangun dengan Node.js + Express (EJS) dan [Baileys](https://github.com/WhiskeySockets/Baileys) sebagai engine WhatsApp multi-device.

- **Kirim pesan** massal / personal / grup lewat dashboard maupun REST API
- **Auto-reply** & balasan berbasis AI + **inbox** percakapan
- **Kampanye**, **template**, **penjadwalan** pesan, dan **opt-in** management
- **Multi-device / sub-session** dengan pembagian kuota harian
- **Webhook** event pesan masuk/keluar, **integrasi Telegram**
- **Anti-ban** bawaan (pacing, tier kontak baru, batch pause) untuk Baileys rc14

---

## Daftar Isi
- [Fitur](#fitur)
- [Teknologi](#teknologi)
- [Prasyarat](#prasyarat)
- [Instalasi](#instalasi)
- [Konfigurasi `.env`](#konfigurasi-env)
- [Menjalankan Aplikasi](#menjalankan-aplikasi)
- [Test & Lint](#test--lint)
- [Cara Penggunaan](#cara-penggunaan)
- [REST API](#rest-api)
- [Anti-Ban (Baileys)](#anti-ban-baileys)
- [Struktur Folder](#struktur-folder)
- [Troubleshooting](#troubleshooting)
- [Lisensi](#lisensi)

---

## Fitur

| Area | Keterangan |
|------|------------|
| WhatsApp | Pairing via QR, multi-device, sub-session, reconnect otomatis |
| Pesan | Kirim personal, bulk (banyak nomor dipisah koma), dan grup; penjadwalan |
| Auto-reply | Aturan kata kunci, balasan AI, mode per-share |
| Inbox | Riwayat chat masuk/keluar, sinkronisasi history |
| Kampanye | Blast terjadwal dengan tag/kampanye |
| Opt-in | Persetujuan penerima (opt-in / opt-out) |
| Webhook | Notifikasi event ke URL milik user |
| Telegram | Bot Telegram terhubung ke inbox |
| Billing | Paket & pembayaran (Duitku) untuk akun client |
| Keamanan | CSRF, rate limit, Helmet, session MySQL, validasi input |

## Teknologi

- **Runtime**: Node.js `>= 20`
- **Web**: Express 4, EJS + express-ejs-layouts, Socket.IO
- **WhatsApp**: `@whiskeysockets/baileys` (v7 rc)
- **Database**: MySQL 5.7+ / 8.x via `mysql2`
- **Lainnya**: node-cron, nodemailer, helmet, express-rate-limit, morgan, pino, qrcode, dotenv

---

## Prasyarat

1. **Node.js >= 20** dan npm
   ```bash
   node -v    # minimal v20
   npm -v
   ```
2. **MySQL** (server berjalan dan kredensial siap)
3. **Git**
4. Nomor WhatsApp untuk dipakai (disarankan nomor khusus/business, bukan nomor pribadi utama)

> **Windows/PowerShell**: jika `npm` diblokir dengan error *"running scripts is disabled"*, gunakan `npm.cmd` (mis. `npm.cmd install`) atau jalankan `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` sekali. Lihat [Troubleshooting](#troubleshooting).

---

## Instalasi

```bash
# 1. Clone repository
git clone https://github.com/ekohendratno/wapi.git
cd wapi

# 2. Install dependencies from the lockfile
npm ci
# PowerShell/Windows bila npm diblokir:
# npm.cmd ci

# 3. Salin file environment
cp .env.example .env
# Windows:
# copy .env.example .env
```

Buat database kosong (skema tabel dibuat otomatis saat pertama kali dijalankan):

```sql
CREATE DATABASE wapi CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

Lalu isi `.env` (minimal bagian SECURITY, DATABASE, SERVER) — lihat bagian selanjutnya.

---

## Konfigurasi `.env`

Saat server pertama kali start, semua tabel dibuat otomatis oleh `lib/InitData.js` (termasuk migrasi kolom), lalu dibuat **admin default** dan beberapa paket contoh.

### Wajib diisi

| Variabel | Contoh | Keterangan |
|----------|--------|------------|
| `SESSION_SECRET` | string acak panjang | Kunci session cookie. **Wajib diganti di produksi.** |
| `JWT_SECRET` | string acak panjang | Kunci JWT. |
| `ADMIN_DEFAULT_PASSWORD` | `RahasiaKuat123!` | Password admin default saat seeding. Jika kosong: dev → `admin123`, produksi → acak (dicetak di log sekali). |
| `DB_HOST` | `localhost` | Host MySQL. |
| `DB_USER` | `wapi_user` | User MySQL. |
| `DB_PASSWORD` | `…` | Password MySQL. |
| `DB_NAME` | `wapi` | Nama database. |
| `DB_PORT` | `3306` | Port MySQL. |
| `SERVER_PORT` | `3001` | Port HTTP aplikasi. |
| `SERVER_URL` | `http://localhost:3001` | Base URL aplikasi (dipakai untuk cookie `secure` & link). |
| `NODE_ENV` | `production` / `development` | Mode aplikasi. |

### Opsional penting

| Variabel | Default | Keterangan |
|----------|---------|------------|
| `ALLOWED_ORIGINS` | – | Daftar origin CORS, dipisah koma. |
| `COOKIE_SAMESITE` | `lax` | `lax` \| `strict` (paling aman dari CSRF) \| `none` (wajib HTTPS). |
| `FORCE_SECURE_COOKIE` | `false` | Paksa cookie `secure` walau bukan HTTPS. |
| `TZ` | `Asia/Jakarta` | Zona waktu. |
| `DB_CONNECTION_LIMIT` | `10` | Pool koneksi DB. |
| `RATE_LIMIT_AUTH_MAX` | `25` | Maks request auth / 15 menit / IP. |
| `RATE_LIMIT_API_MAX` | `120` | Maks request API / menit / IP. |
| `RATE_LIMIT_DASHBOARD_MAX` | `240` | Maks request dashboard / menit / IP. |
| `FEATURE_OPT_IN` | `1` | Opt-in wajib untuk penerima individual; `0` hanya untuk menonaktifkan gate secara eksplisit. |
| `WA_ACCOUNT_DAILY_LIMIT` | `250` | Batas harian bersama untuk device utama dan semua sub-sesi dalam satu keluarga akun WhatsApp. |
| `DUITKU_*` | – | Kredensial pembayaran Duitku (jika memakai billing). |
| `WA_*` | lihat `.env.example` | Parameter anti-ban WhatsApp (lihat [Anti-Ban](#anti-ban-baileys)). |

> Jangan pernah meng-commit `.env` ke Git. File ini sudah masuk `.gitignore`.

---

## Menjalankan Aplikasi

### Mode development (auto-reload)
```bash
npm run dev          # butuh nodemon
```

### Mode produksi
```bash
# Linux/macOS
npm run prod

# Cara generik (semua OS) — NODE_ENV diambil dari .env
npm start
```

### Dengan PM2 (rekomendasi produksi)
Sudah tersedia `ecosystem.config.js`:
```bash
npm install -g pm2
pm2 start ecosystem.config.js
pm2 logs wapi
pm2 save
pm2 startup     # agar otomatis start setelah reboot
```

Setelah start, server berjalan di `SERVER_URL` (default `http://localhost:3001`).

---

## Test & Lint

```bash
npm test
```
Menjalankan:
- `scripts/check-syntax.js` — cek sintaks seluruh file JS
- `scripts/test-security.js` — validasi session key & sanitasi pesan error
- `scripts/test-antiban.js` — logika anti-ban (463/475, tier kontak, batch)
- `scripts/test-message-pipeline.js` — alur antrean, cron, dan socket Baileys tiruan
- `scripts/test-session-recovery.js` — ringkasan sesi berhasil dan gagal dipulihkan
- `scripts/test-throttle.js` — pacing & jitter pengiriman

Tes alur pesan memakai pool database dan socket Baileys tiruan; tes tidak mengirim pesan sungguhan.

Hanya cek sintaks:
```bash
npm run lint
```

> Windows/PowerShell: gunakan `npm.cmd test` bila `npm` diblokir execution policy.

---

## Cara Penggunaan

### 1. Login admin
- Buka `http://localhost:3001/auth/login`
- Akun admin default:
  - **Username**: `admin`
  - **Password**: sesuai `ADMIN_DEFAULT_PASSWORD` di `.env` (dev: `admin123`, produksi: nilai acak yang tercetak di log saat pertama start)
- Dashboard admin: `http://localhost:3001/admin`
- **Segera ganti password admin** setelah login pertama.

### 2. Registrasi akun client
- Buka `http://localhost:3001/auth/register`, isi nama/email/telepon/password.
- Setelah sukses diarahkan ke dashboard client: `/client`.
- Admin juga bisa mengelola user di `/admin/users`.

### 3. Hubungkan nomor WhatsApp (scan QR)
1. Masuk sebagai client, buka menu **Device** → `/client/device`.
2. Tambah device (nama + nomor + paket) untuk menghasilkan `deviceKey`.
3. Buka `/client/device/status?deviceKey=<deviceKey>`.
4. Halaman menampilkan **QR Code** (server memanggil `/session/scan`).
5. Di ponsel: **WhatsApp → Perangkat tertaut → Tautkan perangkat** → scan QR.
6. Setelah terhubung, status device menjadi `connected` dan siap kirim pesan.

> QR kedaluwarsa cepat. Jika gagal, klik muat ulang / tunggu auto-retry.

### 4. Kirim pesan lewat dashboard
- **Pesan** → `/client/message`: pilih device, tulis penerima dan isi pesan, kirim sekarang atau jadwalkan.
- **Penerima**: satu nomor (`0812…` / `62812…`), banyak nomor dipisah **koma**, atau ID grup (`1234567890-123456@g.us`).
- **Kampanye** → `/client/campaign` untuk blast terjadwal.
- **Autoreply** → `/client/autoreply` untuk aturan balasan otomatis.
- **Inbox** → `/client/inbox` untuk melihat percakapan masuk.

### 5. Kirim pesan lewat API
Ambil **API Key** akun di menu **Developer** (`/client/developer`) dan **deviceKey** di menu Device, lalu panggil `/v1/message` (lihat contoh di bawah).

---

## REST API

Semua endpoint di bawah menerima autentikasi via `apiKey` di body.

### Kirim pesan — `POST /v1/message`

Field body:

| Field | Wajib | Keterangan |
|-------|:-----:|------------|
| `apiKey` | ✅ | API key akun client. |
| `deviceKey` | ✅ | Device pengirim. |
| `to` | ✅ | Nomor tujuan (boleh banyak, dipisah koma) atau ID grup. |
| `text` | ✅ | Isi pesan. |
| `isGroup` | – | `true` bila `to` adalah grup. |
| `tags` / `tag` | – | Label pesan. Nilai `opt-in` dari API tidak melewati gate; hanya undangan persetujuan yang dibuat worker internal dapat dikirim ke status pending. |
| `scheduledAt` / `scheduled_at` | – | Jadwal kirim (`YYYY-MM-DD HH:mm:ss`, zona `Asia/Jakarta`). |
| `campaignId` / `campaign_id` | – | ID kampanye (opsional). |

Contoh:
```bash
curl -X POST http://localhost:3001/v1/message \
  -H "Content-Type: application/json" \
  -d '{
    "apiKey": "API_KEY_ANDA",
    "deviceKey": "a1b2c3d4",
    "to": "6281234567890",
    "text": "Halo dari w@pi 👋"
  }'
```

Kirim ke banyak nomor:
```json
{ "apiKey": "...", "deviceKey": "...", "to": "628111,628222,628333", "text": "Pengumuman" }
```

Respons sukses (`201`):
```json
{ "status": "success", "message": "Message registered successfully", "data": { "status": true, "messageId": 123 } }
```

> `/v1/message` hanya **mendaftarkan** pesan ke antrean; pengiriman aktual dilakukan worker/cron. Jika hasil pengiriman tidak pasti, statusnya `unknown` dan tidak dikirim ulang otomatis—verifikasi terlebih dahulu.

Status `unknown` juga dipakai untuk pesan yang masih `processing` saat aplikasi restart. Status ini sengaja tidak tersedia pada aksi retry otomatis agar pesan yang mungkin sudah terkirim tidak terduplikasi.

### Opt-in — `POST /v1/optin` (aktif kecuali `FEATURE_OPT_IN=0`)
```bash
curl -X POST http://localhost:3001/v1/optin \
  -H "Content-Type: application/json" \
  -d '{ "apiKey": "API_KEY_ANDA", "number": "6281234567890", "status": "opt-in", "source": "form" }'
```

### Endpoint internal (session cookie)
| Endpoint | Keterangan |
|----------|------------|
| `GET /health` | Health check server dan DB, jumlah sesi aktif, serta ringkasan inisialisasi sesi saat startup. |
| `GET /session?key=<deviceKey>` | Status sesi device. |
| `GET /session/scan?key=<deviceKey>` | Ambil QR / memicu koneksi (perlu login + CSRF). |
| `GET /client/device/send-state?deviceKey=<deviceKey>` | Status pengiriman & pembatasan device. |
| `GET /asset/sessions/:key/qr.png` | Gambar QR (perlu login owner). |

---

## Anti-Ban (Baileys)

w@pi menerapkan praktik anti-ban mengikuti pola **WAHA**: tidak logout/blackout saat kena `463`/`475`, hanya menahan pengiriman ke **kontak baru** dan memberi jeda bertahap. Parameter di `.env`:

| Variabel | Default | Fungsi |
|----------|---------|--------|
| `WA_SEND_MIN_GAP_MS` | `2500` | Jeda minimum antar pesan per device. |
| `WA_SEND_JITTER_MS` | `2000` | Jeda acak tambahan. |
| `WA_SEND_NEW_CONTACT_MIN_GAP_MS` | `30000` | Jeda minimum untuk kontak **baru** (reachout). |
| `WA_SEND_NEW_CONTACT_JITTER_MS` | `30000` | Jeda acak tambahan kontak baru. |
| `WA_BATCH_SIZE` | `50` | Setelah sekian pesan, device diistirahatkan. |
| `WA_BATCH_PAUSE_MS` | `2700000` | Durasi jeda batch (±45 menit). |
| `WA_MAX_NEW_CONTACTS_PER_REQUEST` | `20` | Batas operasional per request (sisanya di-defer). |
| `WA_ACCOUNT_DAILY_LIMIT` | `250` | Batas antrean/direct API bersama per keluarga device, termasuk sub-sesi. |
| `WA_SAFE_DAILY_PERCENT` | `90` | Persentase batas harian yang dipakai sebagai batas operasi. |
| `WA_REACHOUT_COOLDOWN_MS` | `86400000` | Jeda setelah `463`; berlaku lintas sub-sesi untuk kontak baru. |
| `WA_CAP_COOLDOWN_MS` | `3600000` | Jeda setelah `475`; berlaku lintas sub-sesi. |
| `WA_LOG_LEVEL` | `warn` | Level log Baileys. |
| `WA_COUNTRY_CODE` | `62` | Kode negara untuk payload registrasi. |

> Pembatasan ini adalah pengaman operasional, bukan cara menghindari penegakan WhatsApp dan bukan jaminan bebas blokir. `403` memblokir pengiriman dalam keluarga device sampai ditinjau manual; hasil kirim ambigu berstatus `unknown` dan tidak diulang otomatis. Gunakan persetujuan yang tercatat dan hentikan pengiriman saat layanan menolak.

---

## Struktur Folder

```
wapi/
├── index.js                 # Entry point: HTTP server, Socket.IO, mounting route
├── ecosystem.config.js      # Konfigurasi PM2
├── config.js / config-duitku.js
├── .env / .env.example      # Konfigurasi environment
├── .sessions/               # Data kredensial sesi WhatsApp (dibuat otomatis)
├── lib/                     # Core logic
│   ├── SessionsManager.js   # Koneksi dan lifecycle sesi WhatsApp
│   ├── SendPolicy.js        # Pacing, klasifikasi error, dan gate pengiriman
│   ├── SendBlockedError.js  # Penanda pengiriman yang perlu dicoba ulang
│   ├── MessageManager.js    # Registrasi antrean dan pengiriman pesan
│   └── CronManager.js       # Pemrosesan antrean dan tugas terjadwal
├── routes/
│   ├── admin/               # Route dashboard admin
│   ├── client/              # Route dashboard client
│   ├── authRoutes.js        # Login/register/reset password
│   ├── sessionRoutes.js     # QR & manajemen sesi
│   ├── messageRoutes.js     # /message/send
│   └── v1Routes.js          # Public API (/v1)
├── views/                   # Template EJS (layouts/, admin/, client/, auth/)
├── scripts/                 # Utility & test (check-syntax, test-*)
└── skills/                  # Dokumentasi internal
```

---

## Troubleshooting

**`npm` gagal: "running scripts is disabled on this system" (Windows/PowerShell)**
- Pakai `npm.cmd`:
  ```powershell
  npm.cmd ci
  npm.cmd test
  ```
- Atau ubah execution policy untuk user (sekali):
  ```powershell
  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
  ```

**Gagal konek database / tabel tidak muncul**
- Pastikan MySQL berjalan dan kredensial `DB_*` di `.env` benar.
- Pastikan database (`DB_NAME`) sudah dibuat; tabel dibuat otomatis saat start.
- Cek log saat startup: `Initializing Database...` lalu `Database initialized.`

**Port sudah dipakai (`EADDRINUSE`)**
- Ganti `SERVER_PORT` di `.env`, atau hentikan proses lama (`pm2 delete wapi`, atau task manager).

**QR tidak muncul / gagal pairing**
- Pastikan route `/client/device` diakses sebagai user dengan role `client` dan device miliknya (`access_type = owner`).
- QR cepat kedaluwarsa — tunggu auto-retry atau pilih muat ulang.
- Hapus folder `.sessions/<deviceKey>` lalu scan ulang bila sesi korup.
- Endpoint `/health` menampilkan `session_initialization`; jika `failed` lebih dari 0, periksa log startup dan pastikan kredensial sesi di `.sessions/<deviceKey>/creds.json` tersedia.

**Cookie login tidak tersimpan di produksi (HTTPS)**
- Set `SERVER_URL=https://…` atau `FORCE_SECURE_COOKIE=true` agar cookie `secure` aktif.
- Untuk aplikasi lintas situs, sesuaikan `COOKIE_SAMESITE`.

**Pesan ditahan / status `deferred`**
- Ini perilaku anti-ban (kontak baru melebihi batas, atau device kena `463`/`475`). Pesan otomatis dicoba lagi (`pending`). Cek `/client/queue` dan `/client/device/send-state`.

---

## Lisensi

Lisensi mengikuti field `license` pada `package.json` dan ketentuan pada repositori. Author: **Tim W@Pi <support@jasaedukasi.com>**.
