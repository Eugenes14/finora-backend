# Finora API (Backend)

Backend Finora berbasis **NestJS 12 + TypeScript + PostgreSQL** sesuai `FSD-FINORA-001 v1.0`. Kontrak data, enum, label, dan pesan error diselaraskan dengan referensi frontend `finora-frontend`.

Cakupan yang sudah diimplementasikan:

- **Modul 1 — Akun & Profil**: registrasi, login, logout, profil (`GET/PATCH /api/auth/me`), ganti kata sandi (mencabut sesi lain), daftar/cabut sesi aktif, audit log keamanan, preferensi (zona waktu, tema, notifikasi, ringkasan, pengingat tagihan), cloud sync timestamp, ekspor data JSON, dan hapus akun.
- **Modul 2 — Multi-Akun & Transaksi**: daftar provider, koneksi akun (simulasi sandbox `pending → connected / needs_reauth / error / disconnected`), sinkronisasi idempoten dengan deduplikasi `provider_txn_id`, riwayat sinkronisasi, reauthorize, disconnect, transaksi manual (income/expense/transfer internal) yang menyesuaikan saldo akun, daftar/detail/filter/paginasi transaksi, serta koreksi kategori/deskripsi dengan jejak audit.
- Skema database juga sudah menyiapkan tabel modul berikutnya (`budgets`, `savings_goals`, `recurring_bills`, `bill_payments`, `notifications`, `reports`).

## Prasyarat

- Node.js 20+ (disarankan 24; proyek memakai NestJS 12 yang ESM-first).
- PostgreSQL berjalan di `localhost:5432` (mis. PostgreSQL di Laragon).
- Redis belum dipakai pada Modul 1–2.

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

4. Terapkan skema (idempotent, aman dijalankan ulang; membuat tabel + seed kategori sistem):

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
npm test          # unit test
npm run test:e2e  # butuh PostgreSQL database finora_test
```

- Unit test memakai Jest mode ESM (`--experimental-vm-modules`) karena NestJS 12 murni ESM.
- E2E test membaca `test/setup-env.ts` (default `finora_test`) dan mereset tabel di antara test.

## Endpoint utama

Semua endpoint privat memakai cookie sesi `finora_session` (`HttpOnly`, `SameSite=Lax`, `Secure` saat `NODE_ENV=production`) dan memfilter data berdasarkan pemilik (`user_id`).

### Autentikasi & Profil (Modul 1)

| Method | Path | Fungsi |
| --- | --- | --- |
| POST | `/api/auth/register` | Registrasi + buat sesi |
| POST | `/api/auth/login` | Login + buat sesi |
| POST | `/api/auth/logout` | Logout & hapus sesi |
| GET | `/api/auth/me` | Profil pengguna aktif |
| PATCH | `/api/auth/me` | Ubah nama tampilan |
| PATCH | `/api/auth/password` | Ganti kata sandi (sesi lain dicabut) |
| GET | `/api/auth/sessions` | Daftar sesi aktif |
| DELETE | `/api/auth/sessions/:sessionId` | Cabut sesi |
| GET | `/api/auth/audit-log` | Aktivitas keamanan (20 terbaru) |
| GET | `/api/preferences` | Preferensi pengguna |
| PATCH | `/api/preferences` | Ubah preferensi |
| POST | `/api/cloud-sync` | Perbarui `lastCloudSyncAt` |
| GET | `/api/account/export` | Ekspor seluruh data pengguna (JSON) |
| DELETE | `/api/account` | Hapus akun beserta seluruh datanya |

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

## Keamanan & catatan implementasi

- Password di-hash dengan `bcrypt` (cost 12). Token sesi acak 32 byte, hanya disimpan sebagai hash SHA-256 di database; cookie `HttpOnly`.
- Validasi input server-side dengan `zod` dan pesan error berbahasa Indonesia; semua query finansial difilter `user_id` sehingga data lintas pengguna tidak terekspos (AT-07).
- `helmet`, CORS dengan kredensial untuk `FRONTEND_ORIGIN`, batas body JSON 10kb, dan rate limit 10 percobaan/15 menit untuk register, login, dan ganti password.
- Audit log mencatat aktivitas autentikasi, perubahan profil/kata sandi, pencabutan sesi, koneksi/pemutusan akun, koreksi transaksi, dan penghapusan akun.
- `shortcut: provider bank/e-wallet masih simulasi sandbox deterministik (bukan integrasi API resmi), upgrade saat provider dan izin resmi ditetapkan.` Data provider yang sama diberikan untuk akun yang sama sehingga sinkronisasi ulang menguji deduplikasi tanpa duplikasi transaksi (AT-02).
- `shortcut: frontend finora-frontend saat ini masih simulasi localStorage dan belum memanggil API ini; kredensial demo frontend belum di-seed di backend.` Saat dihubungkan, gunakan `credentials: "include"` dan `FRONTEND_ORIGIN=http://localhost:3000`.
- Belum termasuk: verifikasi email, pemulihan password, integrasi provider nyata, serta modul Budget/Goals/Bills/Dashboard/Reports/Notifications (tabel database sudah disiapkan).
