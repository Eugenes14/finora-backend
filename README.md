# Finora API (Backend)

Backend Finora berbasis **NestJS 12 + TypeScript + PostgreSQL + Prisma** sesuai `FSD-FINORA-001 v1.0`. Kontrak data, enum, label, perhitungan, dan pesan error diselaraskan dengan referensi frontend `finora-frontend`.

Skema database, migration, dan seeder dikelola sepenuhnya dengan **Prisma** (`prisma/schema.prisma`, `prisma/migrations`, `prisma/seed.ts`) — tidak ada file SQL skema manual atau runner migrasi SQL manual. Query runtime aplikasi tetap memakai `pg` (node-postgres) melalui `DatabaseService`.

Seluruh modul fungsional FSD sudah tersedia di backend:

- **Modul 1 — Akun & Profil**: registrasi, login, logout, profil (`GET/PATCH /api/auth/me`), ganti kata sandi (mencabut sesi lain), daftar/cabut sesi aktif, audit log keamanan, preferensi (zona waktu, tema, notifikasi, ringkasan, pengingat tagihan), cloud sync timestamp, ekspor data JSON, dan hapus akun.
- **Modul 2 — Multi-Akun & Transaksi**: daftar provider, koneksi akun (simulasi sandbox `pending → connected / needs_reauth / error / disconnected`), sinkronisasi idempoten yang benar-benar mengambil data baru, menduplikasi `provider_txn_id`, mengimpor transaksi baru, memperbarui saldo, dan mencatat riwayat sinkronisasi, reauthorize, disconnect, transaksi manual (income/expense/transfer internal) yang menyesuaikan saldo akun, daftar/detail/filter/paginasi transaksi (termasuk kategori kustom), serta koreksi kategori/deskripsi dengan jejak audit.
- **Modul 3 — Smart Budgeting**: buat/ubah budget bulanan per kategori atau total, batas anggaran, status aktif/nonaktif, pemakaian (`spent`, `remaining`, `percent`), riwayat semua periode, dan pencegahan duplikat periode+kategori.
- **Modul 4 — Savings Goals**: target tabungan dengan ikon, tenggat opsional, progres manual yang dibatasi tidak melebihi 100% target, milestone notifikasi 25%/50%/75%/100%, ubah target (tidak di bawah progres terkumpul), serta status `active/achieved/cancelled`.
- **Modul 5 — Recurring Bills**: tagihan berulang mingguan/bulanan/tahunan, pengingat H- hari sesuai preferensi, tandai dibayar (opsional membuat transaksi pengeluaran + menyesuaikan saldo) dengan jatuh tempo berikutnya selalu di masa depan, lewati periode, nonaktif/arsip, dan riwayat pembayaran.
- **Modul 6 — Dashboard & Analytics**: total balance akun `connected`, pemasukan/pengeluaran bulanan + perbandingan periode sebelumnya, tren saldo 1M/3M/6M/1Y, arus kas per bucket, komposisi kategori (sistem + kustom) dengan pembulatan sisa terbesar (total 100%), transaksi terbaru, filter periode, dan drill-down transaksi per kategori kustom.
- **Modul 7 — Automated Financial Reports**: snapshot laporan bulanan otomatis untuk setiap bulan yang memiliki transaksi, daftar laporan historis, detail, refresh snapshot, dan ekspor CSV.
- **Modul 8 — Smart Notifications**: pusat notifikasi in-app dengan deduplikasi (`dedupe_key`), pemicu anggaran 80%/100%, tagihan mendekati/lewat jatuh tempo, milestone target, sinkronisasi gagal/perlu otorisasi ulang, ringkasan berkala harian/mingguan/bulanan, tandai dibaca, dan tandai semua dibaca.
- **Verifikasi email & pemulihan kata sandi**: token verifikasi email (24 jam) dan reset kata sandi (15 menit) disimpan sebagai hash; reset kata sandi mencabut seluruh sesi.
- **Snapshot API** (`GET /api/snapshot`) dengan bentuk data yang sama seperti `loadFinanceSnapshot` di frontend; frontend `finora-frontend` sudah terhubung ke seluruh endpoint ini.
- **Akun demo**: `npm run seed` (`prisma db seed`) membuat akun `dev@developer.com` / `developer` beserta data contoh lengkap, dan `POST /api/account/reset-demo` mengembalikan data contoh pengguna.
- **Integrasi provider**: daftar provider (`GET /api/providers`), koneksi, sinkronisasi, dan disconnect sudah dipakai UI Akun; provider sandbox dapat memakai HTTP API (`sandbox-http`) bila env `*_SANDBOX_BASE_URL` + `*_SANDBOX_API_KEY` diisi, atau data dummy deterministik (`sandbox-dummy`).
- **Email/SMTP**: verifikasi email, reset kata sandi, dan notifikasi email dikirim lewat SMTP (`SMTP_*` di `.env`) dengan fallback `jsonTransport` untuk dev/test.
- **Scheduler/worker**: worker periodik (`SCHEDULER_ENABLED`, default interval 15 menit) menjalankan sinkronisasi akun, evaluasi notifikasi, dan pembuatan laporan bulanan; memakai lock Redis bila `REDIS_URL` diisi.
- **Redis opsional**: rate-limit store & lock scheduler; tanpa `REDIS_URL` memakai memory store + lock lokal.
- **Kategori kustom**: `POST/PATCH/DELETE /api/categories` dan UI Pengaturan; kategori sistem tidak dapat diubah/dihapus.

## Prasyarat

- Node.js 20+ (disarankan 24; proyek memakai NestJS 12 yang ESM-first).
- PostgreSQL berjalan di `localhost:5432` (mis. PostgreSQL di Laragon).
- Redis opsional (`REDIS_URL`); tanpa Redis aplikasi tetap berjalan memakai memory store + lock lokal.
- SMTP opsional untuk dev; isi kredensial SMTP nyata agar email benar-benar terkirim.

## Setup lokal (Prisma)

1. Install dependency (sekaligus generate Prisma Client via `postinstall`):

   ```bash
   npm install
   # atau manual: npx prisma generate
   ```

2. Buat database (jika belum ada):

   ```bash
   psql -U postgres -h localhost -p 5432 -d postgres -c "CREATE DATABASE finora;"
   psql -U postgres -h localhost -p 5432 -d postgres -c "CREATE DATABASE finora_test;"
   ```

3. Salin `.env.example` menjadi `.env`, lalu sesuaikan minimal:

   ```env
   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/finora
   PORT=4000
   FRONTEND_ORIGIN=http://localhost:3000
   APP_URL=http://localhost:3000
   NODE_ENV=development
   ```

   Variabel lain yang tersedia: `SMTP_*`, `MAIL_FROM`, `BCA_SANDBOX_*`, `MANDIRI_SANDBOX_*`, `GOPAY_SANDBOX_*`, `OVO_SANDBOX_*`, `DANA_SANDBOX_*`, `SHOPEEPAY_SANDBOX_*`, `PROVIDER_SANDBOX_TIMEOUT_MS`, `REDIS_URL`, `SCHEDULER_ENABLED`, `SCHEDULER_INTERVAL_MS`, `TRUST_PROXY`.

4. Terapkan migration Prisma:

   ```bash
   npm run migrate          # prisma migrate deploy
   ```

   Membuat/menyelaraskan seluruh tabel dari `prisma/migrations` (tanpa file SQL skema manual). Untuk membuat migration baru saat mengubah `prisma/schema.prisma`:

   ```bash
   npm run migrate:dev -- --name nama_perubahan
   ```

   Untuk database test e2e:

   ```bash
   # Git Bash
   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/finora_test npm run migrate

   # PowerShell
   $env:DATABASE_URL="postgresql://postgres:postgres@localhost:5432/finora_test"; npm run migrate
   ```

5. Jalankan seeder Prisma (kategori sistem + akun demo + data contoh):

   ```bash
   npm run seed             # prisma db seed -> prisma/seed.ts
   ```

   Seeder idempotent: kategori sistem di-upsert, akun demo `dev@developer.com` / `developer` dilewati bila sudah ada. Untuk reset total database + seed:

   ```bash
   npm run db:reset         # prisma migrate reset --force (menjalankan seed)
   ```

6. Jalankan API:

   ```bash
   npm run start:dev      # watch mode
   # atau
   npm run build && npm run start:prod
   ```

   API berjalan di `http://localhost:4000`. Cek kesehatan: `GET http://localhost:4000/health` → `{"status":"ok","database":"connected"}`.

## Struktur database (Prisma)

- `prisma/schema.prisma` — definisi seluruh model/tabel, relasi, index, dan unique constraint.
- `prisma/migrations/` — migration SQL yang di-generate Prisma (jangan diedit manual).
- `prisma/seed.ts` — entrypoint `prisma db seed`; memanggil seeder di `src/database/seed-demo.ts`.
- `src/database/prisma.service.ts` — `PrismaService` + global `PrismaModule` (dipakai reset-demo & seeder).
- `src/database/database.service.ts` — `pg.Pool` untuk query runtime aplikasi.

Seeder (`src/database/seed-demo.ts`) menggunakan `PrismaClient`/`Prisma.TransactionClient`: `seedSystemCategories`, `seedDemoDataForUser`, dan `seedDemoUser`.

## SMTP & provider sandbox

- SMTP: isi `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `APP_URL` di `.env`. Jika `SMTP_HOST` kosong, `MailService` memakai `jsonTransport` (dev/test) dan token verifikasi/reset tetap dikembalikan API saat `NODE_ENV !== production`.
- Provider HTTP sandbox: isi `<PROVIDER>_SANDBOX_BASE_URL` dan `<PROVIDER>_SANDBOX_API_KEY` (mis. `BCA_SANDBOX_*`, `MANDIRI_SANDBOX_*`). Backend memanggil `POST {BASE_URL}/sandbox/authorize` dan `POST {BASE_URL}/sandbox/sync` dengan body `{ provider, providerRef, displayName, accountType }`, header `Authorization: Bearer <API_KEY>`, `X-Provider`, `X-Client-Id`, `X-Client-Secret`; respons `{ balance, transactions: [{ providerTxnId, type, categoryId, description, amount, occurredAt }] }`. Jika env kosong, dipakai data dummy deterministik.
- Deploy HTTPS produksi: lihat `deploy/Caddyfile` dan `deploy/README.md`.

## Test & kualitas

```bash
npm run lint
npm run build
npm test          # unit test (16 test)
npm run test:e2e  # e2e test (29 test; butuh PostgreSQL database finora_test)
```

- Unit test memakai Jest mode ESM (`--experimental-vm-modules`) karena NestJS 12 murni ESM.
- E2E test memakai `test/setup-db.ts`: menjalankan `prisma migrate deploy` + seed kategori sistem via Prisma, membaca env `test/setup-env.ts` (default `finora_test`), serial (`maxWorkers: 1`), dan mereset tabel di antara test.
- Test mencakup modul 1–8, SMTP/notifikasi email (via `MailService.sentMessages`), scheduler worker, kategori kustom, serta mock HTTP sandbox provider BCA & Mandiri.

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

Catatan verifikasi/reset: pada `NODE_ENV !== 'production'`, respons register/resend/forgot menyertakan token mentah (`emailVerificationToken`/`resetToken`) untuk pengujian lokal. Di produksi token tidak dikembalikan; email dikirim melalui SMTP (`MailService`) menggunakan tautan `APP_URL/verifikasi-email?token=...` dan `APP_URL/reset-password?token=...`.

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
| GET | `/api/categories` | Kategori sistem + kategori kustom pengguna |
| POST | `/api/categories` | Buat kategori kustom (`name`, `type`, `color?`, `soft?`) |
| PATCH | `/api/categories/:categoryId` | Ubah kategori kustom |
| DELETE | `/api/categories/:categoryId` | Hapus kategori kustom (ditolak jika masih dipakai transaksi) |
| GET | `/api/transactions` | Daftar/filter/paginasi transaksi |
| GET | `/api/transactions/:transactionId` | Detail transaksi + audit |
| GET | `/api/transactions/:transactionId/audits` | Jejak audit koreksi |
| POST | `/api/transactions` | Catat transaksi manual / transfer internal |
| PATCH | `/api/transactions/:transactionId` | Koreksi kategori/deskripsi (tercatat audit) |

Filter `GET /api/transactions`: `search`, `type`, `accountId` (uuid/`none`/`all`), `categoryId` (sistem atau kategori kustom milik pengguna), `from`, `to` (`YYYY-MM-DD`), `minAmount`, `maxAmount`, `limit` (1–100, default 20), `offset`. Batas tanggal mengikuti zona waktu preferensi pengguna (BR-05).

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
- Provider bank/e-wallet: mode `sandbox-http` memanggil HTTP API sandbox bila `<PROVIDER>_SANDBOX_BASE_URL` + `_API_KEY` diisi; jika tidak, mode `sandbox-dummy` memakai data deterministik yang sama untuk akun yang sama sehingga sinkronisasi ulang menguji deduplikasi (AT-02). Kredensial/endpoint resmi provider tetap perlu diisi untuk integrasi nyata.
- Email: verifikasi email, reset password, dan notifikasi email dikirim lewat SMTP bila `SMTP_*` diisi; tanpa SMTP dipakai `jsonTransport` + token dev (hanya non-production). Verifikasi/reset token disimpan sebagai hash; reset mencabut semua sesi.
- Scheduler worker berjalan periodik (`SCHEDULER_ENABLED=true`, default setiap 15 menit) untuk sync akun, evaluasi notifikasi, dan laporan bulanan; gunakan Redis (`REDIS_URL`) untuk lock lintas instance dan rate-limit store.
- Frontend `finora-frontend` sudah terhubung ke API ini melalui `src/lib/api.ts` + `src/lib/store.ts` (snapshot `/api/snapshot`, cookie sesi `credentials: "include"`, CORS `FRONTEND_ORIGIN=http://localhost:3000`), termasuk halaman verifikasi email, reset password, kategori kustom, dan unduh CSV laporan via backend.
- Hardening HTTPS produksi: `deploy/Caddyfile` (TLS otomatis + HSTS) dan `deploy/README.md`; set `NODE_ENV=production`, `TRUST_PROXY=true`, cookie otomatis `Secure`.
