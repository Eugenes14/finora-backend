# Finora API (Backend)

Backend Finora berbasis **NestJS 12 + TypeScript + PostgreSQL** sesuai `FSD-FINORA-001 v1.0`. Kontrak data, enum, label, perhitungan, dan pesan error diselaraskan dengan referensi frontend `finora-frontend`.

Seluruh modul fungsional FSD sudah tersedia di backend:

- **Modul 1 — Akun & Profil**: registrasi, login, logout, profil (`GET/PATCH /api/auth/me`), ganti kata sandi (mencabut sesi lain), daftar/cabut sesi aktif, audit log keamanan, preferensi (zona waktu, tema, notifikasi, ringkasan, pengingat tagihan), cloud sync timestamp, ekspor data JSON, dan hapus akun.
- **Modul 2 — Multi-Akun & Transaksi**: daftar provider, koneksi akun (simulasi sandbox `pending → connected / needs_reauth / error / disconnected`), sinkronisasi idempoten dengan deduplikasi `provider_txn_id`, riwayat sinkronisasi, reauthorize, disconnect, transaksi manual (income/expense/transfer internal) yang menyesuaikan saldo akun, daftar/detail/filter/paginasi transaksi, serta koreksi kategori/deskripsi dengan jejak audit.
- **Modul 3 — Smart Budgeting**: buat/ubah budget bulanan per kategori atau total, batas anggaran, status aktif/nonaktif, pemakaian (`spent`, `remaining`, `percent`), riwayat semua periode, dan pencegahan duplikat periode+kategori.
- **Modul 4 — Savings Goals**: target tabungan dengan ikon, tenggat opsional, progres manual, milestone notifikasi 25%/50%/75%/100%, ubah target, serta status `active/achieved/cancelled`.
- **Modul 5 — Recurring Bills**: tagihan berulang mingguan/bulanan/tahunan, pengingat H- hari sesuai preferensi, tandai dibayar (opsional membuat transaksi pengeluaran + menyesuaikan saldo), lewati periode, nonaktif/arsip, dan riwayat pembayaran.
- **Modul 6 — Dashboard & Analytics**: total balance akun `connected`, pemasukan/pengeluaran bulanan + perbandingan periode sebelumnya, tren saldo 1M/3M/6M/1Y, arus kas per bucket, komposisi kategori dengan pembulatan sisa terbesar (total 100%), transaksi terbaru, filter periode, dan drill-down transaksi per kategori.
- **Modul 7 — Automated Financial Reports**: snapshot laporan bulanan otomatis untuk setiap bulan yang memiliki transaksi, daftar laporan historis, detail, refresh snapshot, dan ekspor CSV.
- **Modul 8 — Smart Notifications**: pusat notifikasi in-app dengan deduplikasi (`dedupe_key`), pemicu anggaran 80%/100%, tagihan mendekati/lewat jatuh tempo, milestone target, sinkronisasi gagal/perlu otorisasi ulang, ringkasan berkala harian/mingguan/bulanan, tandai dibaca, dan tandai semua dibaca.
- **Verifikasi email & pemulihan kata sandi**: token verifikasi email (24 jam) dan reset kata sandi (15 menit) disimpan sebagai hash; reset kata sandi mencabut seluruh sesi.
- **Snapshot API** (`GET /api/snapshot`) dengan bentuk data yang sama seperti `loadFinanceSnapshot` di frontend; frontend `finora-frontend` sudah terhubung ke seluruh endpoint ini.
- **Akun demo**: `npm run migrate` membuat akun `dev@developer.com` / `developer` beserta data contoh lengkap, dan `POST /api/account/reset-demo` mengembalikan data contoh pengguna.
- **Integrasi provider**: daftar provider (`GET /api/providers`), koneksi, sinkronisasi, dan disconnect sudah dipakai UI Akun; mode tetap sandbox deterministik di server.

## Prasyarat

- Node.js 20+ (disarankan 24; proyek memakai NestJS 12 yang ESM-first).
- PostgreSQL berjalan di `localhost:5432` (mis. PostgreSQL di Laragon).
- Redis belum dipakai (peran final Redis ditentukan pada tahap desain teknis lanjutan).

## Setup lokal

1. Install dependency:

   ```bash
   npm install
   ```

2. Buat database (jika belum ada):

   ```bash
   psql -U postgres -h localhost -p 5432 -d postgres -c "CREATE DATABASE finora;"
   psql -U postgres -h localhost -p 5432 -d postgres -c "CREATE DATABASE finora_test;"
   ```

3. Salin `.env.example` menjadi `.env`, lalu sesuaikan:

   ```env
   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/finora
   PORT=4000
   FRONTEND_ORIGIN=http://localhost:3000
   NODE_ENV=development
   ```

4. Terapkan skema (idempotent, aman dijalankan ulang; membuat seluruh tabel + seed kategori sistem):

   ```bash
   npm run migrate
   ```

   Untuk database test e2e:

   ```bash
   # Git Bash
   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/finora_test npm run migrate

   # PowerShell
   $env:DATABASE_URL="postgresql://postgres:postgres@localhost:5432/finora_test"; npm run migrate
   ```

5. Jalankan API:

   ```bash
   npm run start:dev      # watch mode
   # atau
   npm run build && npm run start:prod
   ```

   API berjalan di `http://localhost:4000`. Cek kesehatan: `GET http://localhost:4000/health` → `{"status":"ok","database":"connected"}`.

## Test & kualitas

```bash
npm run lint
npm run build
npm test          # unit test (16 test)
npm run test:e2e  # e2e test (24 test; butuh PostgreSQL database finora_test)
```

- Unit test memakai Jest mode ESM (`--experimental-vm-modules`) karena NestJS 12 murni ESM.
- E2E test membaca `test/setup-env.ts` (default `finora_test`), dijalankan serial (`maxWorkers: 1`), dan mereset tabel di antara test.

## Endpoint utama

Semua endpoint privat memakai cookie sesi `finora_session` (`HttpOnly`, `SameSite=Lax`, `Secure` saat `NODE_ENV=production`) dan memfilter data berdasarkan pemilik (`user_id`).

### Autentikasi, Profil & Keamanan (Modul 1)

| Method | Path | Fungsi |
| --- | --- | --- |
| POST | `/api/auth/register` | Registrasi + buat sesi + token verifikasi email |
| POST | `/api/auth/login` | Login + buat sesi |
| POST | `/api/auth/logout` | Logout & hapus sesi |
| GET | `/api/auth/me` | Profil pengguna aktif |
| PATCH | `/api/auth/me` | Ubah nama tampilan |
| PATCH | `/api/auth/password` | Ganti kata sandi (sesi lain dicabut) |
| GET | `/api/auth/sessions` | Daftar sesi aktif |
| DELETE | `/api/auth/sessions/:sessionId` | Cabut sesi |
| GET | `/api/auth/audit-log` | Aktivitas keamanan (20 terbaru) |
| GET | `/api/preferences` | Preferensi pengguna |
| PATCH | `/api/preferences` | Ubah preferensi (zona waktu, tema, notifikasi, ringkasan, H- tagihan) |
| POST | `/api/cloud-sync` | Perbarui `lastCloudSyncAt` |
| GET | `/api/account/export` | Ekspor seluruh data pengguna (JSON) |
| DELETE | `/api/account` | Hapus akun beserta seluruh datanya |
| POST | `/api/account/reset-demo` | Atur ulang data keuangan ke contoh awal (profil/preferensi tetap) |
| POST | `/api/auth/verify-email` | Verifikasi email dengan token |
| POST | `/api/auth/resend-verification` | Buat ulang token verifikasi email |
| GET | `/api/auth/email-status` | Status verifikasi email |
| POST | `/api/auth/forgot-password` | Minta token reset kata sandi |
| POST | `/api/auth/reset-password` | Reset kata sandi dengan token |

Catatan verifikasi/reset: pada `NODE_ENV !== 'production'`, respons register/resend/forgot menyertakan token mentah (`emailVerificationToken`/`resetToken`) untuk pengujian lokal. Di produksi token tidak dikembalikan; pengiriman email membutuhkan integrasi SMTP/email yang belum dikonfigurasi.

### Multi-Akun & Transaksi (Modul 2)

| Method | Path | Fungsi |
| --- | --- | --- |
| GET | `/api/providers` | Daftar provider bank/e-wallet |
| GET | `/api/accounts` | Daftar akun terhubung |
| POST | `/api/accounts` | Mulai koneksi akun (`pending`) |
| POST | `/api/accounts/:accountId/complete` | Selesaikan otorisasi sandbox + sinkronisasi awal |
| POST | `/api/accounts/:accountId/fail` | Catat kegagalan (`cancelled`, `expired`, `provider_error`) |
| POST | `/api/accounts/:accountId/reauthorize` | Hubungkan ulang / sinkronkan ulang |
| POST | `/api/accounts/:accountId/sync` | Sinkronisasi akun (idempoten) |
| POST | `/api/accounts/sync-all` | Sinkronisasi semua akun `connected` |
| POST | `/api/accounts/:accountId/disconnect` | Putuskan koneksi akun |
| GET | `/api/sync-logs` | Riwayat sinkronisasi (`?accountId=`) |
| GET | `/api/categories` | Kategori sistem |
| GET | `/api/transactions` | Daftar/filter/paginasi transaksi |
| GET | `/api/transactions/:transactionId` | Detail transaksi + audit |
| GET | `/api/transactions/:transactionId/audits` | Jejak audit koreksi |
| POST | `/api/transactions` | Catat transaksi manual / transfer internal |
| PATCH | `/api/transactions/:transactionId` | Koreksi kategori/deskripsi (tercatat audit) |

Filter `GET /api/transactions`: `search`, `type`, `accountId` (uuid/`none`/`all`), `categoryId`, `from`, `to` (`YYYY-MM-DD`), `minAmount`, `maxAmount`, `limit` (1–100, default 20), `offset`. Batas tanggal mengikuti zona waktu preferensi pengguna (BR-05).

### Budgets, Goals, Bills

| Method | Path | Fungsi |
| --- | --- | --- |
| GET | `/api/budgets` | Semua budget + `usage` (`spent`, `remaining`, `percent`) |
| POST | `/api/budgets` | Buat budget (`name`, `categoryId`, `amountLimit`, `month`) |
| PATCH | `/api/budgets/:budgetId` | Ubah budget |
| PATCH | `/api/budgets/:budgetId/status` | Aktifkan/nonaktifkan budget |
| GET | `/api/goals` | Daftar target tabungan |
| POST | `/api/goals` | Buat target (`name`, `targetAmount`, `targetDate`, `icon`) |
| PATCH | `/api/goals/:goalId` | Ubah target |
| POST | `/api/goals/:goalId/progress` | Tambah progres (`amount`) |
| PATCH | `/api/goals/:goalId/status` | Ubah status (`active`, `achieved`, `cancelled`) |
| GET | `/api/bills` | Daftar tagihan berulang |
| GET | `/api/bill-payments` | Riwayat pembayaran tagihan |
| POST | `/api/bills` | Buat tagihan berulang |
| PATCH | `/api/bills/:billId` | Ubah tagihan |
| POST | `/api/bills/:billId/pay` | Tandai dibayar (`paidOn`, `createTransaction`, `accountId`) |
| POST | `/api/bills/:billId/skip` | Lewati satu periode |
| PATCH | `/api/bills/:billId/status` | Ubah status (`active`, `inactive`, `archived`) |

### Dashboard, Analytics, Reports, Notifications

| Method | Path | Fungsi |
| --- | --- | --- |
| GET | `/api/dashboard?range=1M\|3M\|6M\|1Y` | Ringkasan saldo, bulanan, tren, kategori, transaksi terbaru |
| GET | `/api/analytics?range=...&categoryId=...` | Totals + pembanding, bucket arus kas, tren, kategori, drill-down |
| GET | `/api/snapshot` | Snapshot lengkap (mirror `loadFinanceSnapshot` frontend) |
| GET | `/api/reports` | Pastikan & daftar laporan bulanan otomatis |
| GET | `/api/reports/:reportId` | Detail laporan |
| POST | `/api/reports/:reportId/refresh` | Bentuk ulang snapshot dari data terbaru |
| GET | `/api/reports/:reportId/csv` | Unduh CSV laporan |
| GET | `/api/notifications` | Evaluasi & daftar notifikasi |
| POST | `/api/notifications/read-all` | Tandai semua notifikasi dibaca |
| PATCH | `/api/notifications/:notificationId/read` | Tandai satu notifikasi dibaca |

## Keamanan & catatan implementasi

- Password di-hash dengan `bcrypt` (cost 12). Token sesi acak 32 byte, hanya disimpan sebagai hash SHA-256 di database; cookie `HttpOnly`.
- Validasi input server-side dengan `zod` dan pesan error berbahasa Indonesia; semua query finansial difilter `user_id` sehingga data lintas pengguna tidak terekspos (AT-07).
- `helmet`, CORS dengan kredensial untuk `FRONTEND_ORIGIN`, batas body JSON 10kb, dan rate limit 10 percobaan/15 menit untuk register, login, ganti password, forgot/reset password.
- Audit log mencatat aktivitas autentikasi, verifikasi email, reset kata sandi, perubahan profil/kata sandi, pencabutan sesi, koneksi/pemutusan akun, koreksi transaksi, dan penghapusan akun.
- Perhitungan finansial backend memakai aturan yang sama dengan frontend: periode bulanan mengikuti timezone preferensi (BR-05), persentase kategori memakai metode sisa terbesar agar berjumlah 100%, net cash flow = pemasukan − pengeluaran, transfer internal tidak dihitung pemasukan/pengeluaran, dan notifikasi memakai `dedupe_key` unik per pemicu/periode (BR-10).
- `shortcut: provider bank/e-wallet masih simulasi sandbox deterministik di server (bukan integrasi API resmi), upgrade saat provider, kredensial, dan izin resmi ditetapkan.` Data provider yang sama diberikan untuk akun yang sama sehingga sinkronisasi ulang menguji deduplikasi tanpa duplikasi transaksi (AT-02).
- `shortcut: pengiriman email verifikasi/reset password belum terhubung ke SMTP; token hanya dikembalikan pada NODE_ENV !== production untuk pengujian.` Integrasikan penyedia email sebelum produksi.
- Frontend `finora-frontend` sudah terhubung ke API ini melalui `src/lib/api.ts` + `src/lib/store.ts` (snapshot `/api/snapshot`, cookie sesi `credentials: "include"`, CORS `FRONTEND_ORIGIN=http://localhost:3000`).
- Redis belum dipakai; seluruh state (sesi, notifikasi, sinkronisasi) berjalan di PostgreSQL.
