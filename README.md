# POSKasir Release (Public)

Repository rilis resmi aplikasi **POSKasir** untuk pembaruan otomatis pada **Localhost (Laragon/Windows)** maupun **Hosting / VPS (aaPanel / Nginx / PM2)**.

- **Versi Terbaru:** `v2.4`
- **Manifest URL:** `https://raw.githubusercontent.com/antounba/poskasir-release/main/manifest.json`
- **Paket ZIP:** `poskasir-v2.4.zip`
- **SHA-256:** `8a392140f2a7a579f773c5c6fa923af78b57b3dd24d4c19dc18924044e83b0dc`

## Cara Update
1. **Lewat Aplikasi (Direkomendasikan):**
   Buka menu **Pengaturan -> Backup & Update**, pastikan Sumber Update mengarah ke:
   - Manifest URL: `https://raw.githubusercontent.com/antounba/poskasir-release/main/manifest.json`
   - GitHub Repo: `antounba/poskasir-release`
   Klik **Cek Update** lalu klik **Update Sekarang (ZIP)** atau **Update via GitHub**.
   Database akan di-backup otomatis dan migrasi tabel/kolom baru dijalankan otomatis.

2. **Lewat Terminal (jika server hasil `git clone` repo release ini):**
   ```bash
   git pull origin main
   cd pos-backend && npm install --production
   pm2 restart pos-backend
   ```
   Migrasi database otomatis berjalan saat server backend start.
