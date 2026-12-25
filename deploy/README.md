# Deploy HTTPS Produksi

1. Build backend & frontend lalu jalankan keduanya di belakang reverse proxy HTTPS (contoh: Caddy, Nginx, atau platform cloud yang menyediakan TLS).
2. Set environment backend produksi:
   ```env
   NODE_ENV=production
   PORT=4000
   DATABASE_URL=postgresql://user:password@host:5432/finora
   FRONTEND_ORIGIN=https://app.domain-kamu
   APP_URL=https://app.domain-kamu
   TRUST_PROXY=true
   ```
3. Cookie sesi `finora_session` otomatis memakai flag `Secure` saat `NODE_ENV=production`; pastikan aplikasi hanya diakses lewat HTTPS. `TRUST_PROXY=true` membuat Express membaca `X-Forwarded-*` dari reverse proxy (rate limit & IP klien benar).
4. Jalankan Caddy dengan file `deploy/Caddyfile`:
   ```bash
   API_DOMAIN=api.domain-kamu FRONTEND_DOMAIN=app.domain-kamu caddy run --config deploy/Caddyfile
   ```
   Caddy mengurus sertifikat TLS otomatis dan mengarahkan `api.domain` ke backend `127.0.0.1:4000` serta `app.domain` ke frontend `127.0.0.1:3000`.
5. Isi SMTP nyata (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`) agar email verifikasi, reset password, dan notifikasi benar-benar terkirim.
6. Isi kredensial sandbox provider di `.env` (mis. `BCA_SANDBOX_BASE_URL`, `BCA_SANDBOX_API_KEY`, `MANDIRI_SANDBOX_BASE_URL`, `MANDIRI_SANDBOX_API_KEY`). Tanpa itu provider memakai data dummy deterministik.
7. Opsional: jalankan Redis dan isi `REDIS_URL` untuk rate-limit store lintas instance dan lock scheduler; tanpa Redis digunakan memory store + lock lokal.
8. Untuk menjalankan scheduler worker di lebih dari satu instance, gunakan Redis lock (`REDIS_URL`) agar tugas periodik tidak dobel; atau jalankan worker hanya di satu instance dengan `SCHEDULER_ENABLED=true` dan instance lain `SCHEDULER_ENABLED=false`.
